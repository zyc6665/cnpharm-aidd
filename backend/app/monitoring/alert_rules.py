# backend/app/monitoring/alert_rules.py
"""告警规则模块

根据详细设计说明书 7.3 节实现。
定义系统告警规则，用于检测各类异常情况。
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from enum import Enum
from typing import Any, Callable, Dict, List, Optional, Tuple
import asyncio
import logging
import os

from app.common.time import utcnow
from app.config import settings
from app.monitoring.alert_manager import AlertManager, AlertSeverity, get_alert_manager

logger = logging.getLogger(__name__)

# 指标采集周期与「多久读不到算采集失效」。告警检查与指标采集是 beat 上
# 两个独立任务：只要 run_alert_checks 还在跑，就能用本进程记录的时间戳
# 判断采集链路是否已经停摆，不需要再读一次指标来「自证」。
METRIC_COLLECTION_INTERVAL_SECONDS = 60
METRIC_STALE_COLLECTION_CYCLES = 3
METRIC_STALE_AFTER_SECONDS = (
    METRIC_COLLECTION_INTERVAL_SECONDS * METRIC_STALE_COLLECTION_CYCLES
)

# 采集失效告警用独立命名空间，避免和业务规则状态/去重键互相覆盖。
METRIC_COLLECTION_ALERT_PREFIX = "metric_collection_stale"


class RuleType(str, Enum):
    """规则类型"""
    THRESHOLD = "threshold"           # 阈值规则
    RATE = "rate"                     # 速率规则
    COMPARISON = "comparison"         # 比较规则
    ANOMALY = "anomaly"              # 异常检测规则


class ComparisonOperator(str, Enum):
    """比较运算符"""
    GT = "gt"       # 大于
    GTE = "gte"     # 大于等于
    LT = "lt"       # 小于
    LTE = "lte"     # 小于等于
    EQ = "eq"       # 等于
    NEQ = "neq"     # 不等于


@dataclass
class AlertRuleConfig:
    """告警规则配置"""
    name: str                           # 规则名称
    description: str                    # 规则描述
    rule_type: RuleType                 # 规则类型
    metric_name: str                    # 指标名称
    severity: AlertSeverity             # 告警级别
    threshold: Optional[float] = None   # 阈值
    operator: ComparisonOperator = ComparisonOperator.GT
    duration: int = 60                  # 持续时间（秒）
    cooldown: int = 300                 # 冷却时间（秒）
    enabled: bool = True                # 是否启用
    labels: Dict[str, str] = field(default_factory=dict)
    annotations: Dict[str, str] = field(default_factory=dict)


@dataclass
class RuleState:
    """规则状态"""
    rule_name: str
    is_firing: bool = False
    firing_since: Optional[datetime] = None
    last_triggered: Optional[datetime] = None
    last_value: Optional[float] = None
    trigger_count: int = 0
    # 本轮持续超阈值期间是否已经发过告警。``is_firing`` 在首次进入时就置
    # True（此时还没到 duration、尚未告警），不能用它判断「本轮告过警」；
    # 否则冷却一过会重复告警，且 duration 内回落还会发出空恢复。
    alerted_in_episode: bool = False


class AlertRuleEngine:
    """告警规则引擎

    负责评估告警规则并触发告警。
    """

    def __init__(
        self,
        alert_manager: Optional[AlertManager] = None,
        *,
        metric_stale_after_seconds: int = METRIC_STALE_AFTER_SECONDS,
    ):
        """初始化规则引擎

        Args:
            alert_manager: 告警管理器
            metric_stale_after_seconds: 指标多久没有成功读到就判定采集失效
        """
        self.alert_manager = alert_manager
        self.rules: Dict[str, AlertRuleConfig] = {}
        self.states: Dict[str, RuleState] = {}
        self._metric_providers: Dict[str, Callable] = {}
        self._metric_stale_after_seconds = max(int(metric_stale_after_seconds), 1)

        # 指标采集健康度的进程内记录：最后一次成功读取的时间与值、首次
        # 观察到该指标的时间，以及本轮采集失效告警是否已发出/始于何时。
        self._metric_last_success: Dict[str, datetime] = {}
        self._metric_last_value: Dict[str, float] = {}
        self._metric_first_seen: Dict[str, datetime] = {}
        self._collection_failure_alerted: set[str] = set()
        self._collection_failure_since: Dict[str, datetime] = {}

    def register_rule(self, rule: AlertRuleConfig) -> None:
        """注册告警规则

        Args:
            rule: 告警规则配置
        """
        self.rules[rule.name] = rule
        self.states[rule.name] = RuleState(rule_name=rule.name)
        logger.info(f"Registered alert rule: {rule.name}")

    def unregister_rule(self, rule_name: str) -> None:
        """注销告警规则

        Args:
            rule_name: 规则名称
        """
        if rule_name in self.rules:
            del self.rules[rule_name]
            del self.states[rule_name]
            logger.info(f"Unregistered alert rule: {rule_name}")

    def register_metric_provider(
        self,
        metric_name: str,
        provider: Callable[[], Optional[float]]
    ) -> None:
        """注册指标提供者

        Args:
            metric_name: 指标名称
            provider: 指标获取函数；返回 ``None`` 表示「无数据」（指标键缺失、
                数据源不可用等），与读数 ``0`` 是两回事，规则引擎不得把前者
                当成健康值。
        """
        self._metric_providers[metric_name] = provider

    async def get_metric_value(self, metric_name: str) -> Optional[float]:
        """获取指标值

        Args:
            metric_name: 指标名称

        Returns:
            Optional[float]: 指标值
        """
        provider = self._metric_providers.get(metric_name)
        if provider is None:
            logger.warning(f"No provider for metric: {metric_name}")
            return None

        try:
            if asyncio.iscoroutinefunction(provider):
                return await provider()
            return provider()
        except Exception as e:
            logger.error(f"Error getting metric {metric_name}: {e}")
            return None

    def _compare(
        self,
        value: float,
        threshold: float,
        operator: ComparisonOperator
    ) -> bool:
        """比较值与阈值

        Args:
            value: 当前值
            threshold: 阈值
            operator: 比较运算符

        Returns:
            bool: 比较结果
        """
        if operator == ComparisonOperator.GT:
            return value > threshold
        elif operator == ComparisonOperator.GTE:
            return value >= threshold
        elif operator == ComparisonOperator.LT:
            return value < threshold
        elif operator == ComparisonOperator.LTE:
            return value <= threshold
        elif operator == ComparisonOperator.EQ:
            return value == threshold
        elif operator == ComparisonOperator.NEQ:
            return value != threshold
        return False

    async def evaluate_rule(self, rule: AlertRuleConfig) -> Tuple[bool, Optional[float]]:
        """评估单个规则

        Args:
            rule: 告警规则

        Returns:
            Tuple[bool, Optional[float]]: (是否触发, 当前值)
        """
        if not rule.enabled:
            return False, None

        value = await self.get_metric_value(rule.metric_name)
        if value is None:
            return False, None

        # 只有真正读到值才算「采集成功」。读不到（键过期、缓存/DB 异常）
        # 不刷新时间戳，由 _check_metric_collection_health 单独判定失效。
        self._metric_last_success[rule.metric_name] = utcnow()
        self._metric_last_value[rule.metric_name] = value

        if rule.threshold is None:
            return False, value

        is_triggered = self._compare(value, rule.threshold, rule.operator)
        return is_triggered, value

    async def check_rule(self, rule_name: str) -> Optional[Dict[str, Any]]:
        """检查规则并可能触发告警

        Args:
            rule_name: 规则名称

        Returns:
            Optional[Dict]: 告警信息（如果触发）
        """
        rule = self.rules.get(rule_name)
        if rule is None:
            return None

        state = self.states[rule_name]
        now = utcnow()

        is_triggered, value = await self.evaluate_rule(rule)
        state.last_value = value

        # 「读不到」不是「已恢复」。指标键过期/被删时 value 为 None，
        # 必须原样保留 is_firing / alerted_in_episode，不能走下面的恢复
        # 分支发出 current_value=None 的假恢复。采集失效由独立的
        # _check_metric_collection_health 告警，混进业务规则状态会掩盖
        # 真实的业务告警。
        if value is None:
            return None

        if is_triggered:
            if not state.is_firing:
                state.is_firing = True
                state.firing_since = now
                state.alerted_in_episode = False
                return None

            # 检查持续时间
            duration = (now - state.firing_since).total_seconds()
            if duration < rule.duration:
                return None

            # 同一段持续超阈值只告警一次。冷却不是「按周期重复告警」的意思：
            # 它只抑制恢复之后再次超阈值的*新*一轮，这里必须在冷却判断之前
            # 短路，否则冷却一过就会对同一段持续状态反复告警。
            if state.alerted_in_episode:
                return None

            # 冷却时间只抑制「新一轮告警」，不能连恢复判定一起短路：
            # 否则恢复会一直卡到冷却结束，is_firing 长时间停留在过期状态。
            if state.last_triggered is not None:
                cooldown_end = state.last_triggered + timedelta(seconds=rule.cooldown)
                if now < cooldown_end:
                    return None

            # 触发告警
            state.last_triggered = now
            state.trigger_count += 1
            state.alerted_in_episode = True

            alert_info = {
                "event": "firing",
                "rule_name": rule.name,
                "description": rule.description,
                "severity": rule.severity.value,
                "metric_name": rule.metric_name,
                "current_value": value,
                "threshold": rule.threshold,
                "operator": rule.operator.value,
                "duration": duration,
                "trigger_count": state.trigger_count,
                "labels": rule.labels,
                "annotations": rule.annotations
            }

            # 发送告警
            await self._notify_alert_manager(
                title=f"Alert: {rule.name}",
                message=(
                    f"{rule.description}. Current value: {value}, "
                    f"threshold: {rule.threshold}"
                ),
                severity=rule.severity,
                labels=rule.labels,
                annotations={**rule.annotations, "event": "firing"},
                dedupe_key=f"rule:{rule.name}",
                cooldown=rule.cooldown,
            )

            logger.warning(f"Alert triggered: {rule.name}, value={value}, threshold={rule.threshold}")
            return alert_info

        # 恢复：本轮确实告过警、现在回落，才发一次恢复事件。
        # ``is_firing`` 在首次进入时就为 True，但那时未必告过警；若在 duration
        # 内回落，发恢复就是「从未告警却先发恢复」。无论是否发恢复都要清掉
        # 本轮标记，下一轮从干净状态开始。
        if state.is_firing:
            was_alerted = state.alerted_in_episode
            state.is_firing = False
            state.firing_since = None
            state.alerted_in_episode = False
            if not was_alerted:
                return None
            recovery_info = {
                "event": "recovery",
                "rule_name": rule.name,
                "description": rule.description,
                "severity": rule.severity.value,
                "metric_name": rule.metric_name,
                "current_value": value,
                "threshold": rule.threshold,
                "operator": rule.operator.value,
                "labels": rule.labels,
                "annotations": rule.annotations,
            }
            await self._notify_alert_manager(
                title=f"Resolved: {rule.name}",
                message=(
                    f"{rule.description}. Current value: {value}, "
                    f"threshold: {rule.threshold}"
                ),
                severity=AlertSeverity.INFO,
                labels=rule.labels,
                annotations={**rule.annotations, "event": "recovery"},
                dedupe_key=f"rule:{rule.name}:recovery",
                cooldown=0,
            )
            logger.info(f"Alert resolved: {rule.name}")
            return recovery_info

        return None

    async def _notify_alert_manager(
        self,
        *,
        title: str,
        message: str,
        severity: AlertSeverity,
        labels: Dict[str, str],
        annotations: Dict[str, str],
        dedupe_key: str,
        cooldown: int,
    ) -> None:
        """发送通知；通道故障不得影响规则状态机与其它规则的评估。"""
        if not self.alert_manager:
            return
        try:
            await self.alert_manager.send_alert(
                title=title,
                message=message,
                severity=severity,
                source="alert_rule_engine",
                labels=labels,
                annotations=annotations,
                dedupe_key=dedupe_key,
                cooldown=cooldown,
            )
        except Exception:
            logger.exception("Failed to send alert notification: %s", title)

    async def check_all_rules(self) -> List[Dict[str, Any]]:
        """检查所有规则

        Returns:
            List[Dict]: 触发的告警列表
        """
        alerts = []
        # 本轮告警检查自身的运行时间戳：与指标采集任务无关，beat 活着就能判。
        now = utcnow()
        for rule_name in list(self.rules):
            try:
                alert = await self.check_rule(rule_name)
            except Exception:
                # 单条规则/单个指标读取失败不能让其它规则也不跑
                logger.exception("Alert rule %s failed; continuing", rule_name)
                continue
            if alert:
                alerts.append(alert)
        try:
            alerts.extend(await self._check_metric_collection_health(now))
        except Exception:
            # 采集健康检查自身出错也不能吞掉本轮已经产生的业务告警
            logger.exception("Metric collection health check failed; continuing")
        return alerts

    async def _check_metric_collection_health(
        self, now: datetime
    ) -> List[Dict[str, Any]]:
        """检查指标采集是否已经停摆，必要时发出独立的采集失效告警。

        只用本轮 ``run_alert_checks`` 的时间戳与进程内记录的最后成功读取
        时间判断，不重新读指标，因此不依赖采集任务自己还能写入。失效告警
        不写入任何 ``RuleState``；恢复只能由「失效之后又读到正常值」触发，
        读不到永远不算恢复。
        """
        monitored = sorted({
            rule.metric_name
            for rule in self.rules.values()
            if rule.enabled and rule.metric_name in self._metric_providers
        })
        alerts: List[Dict[str, Any]] = []

        for metric_name in monitored:
            first_seen = self._metric_first_seen.setdefault(metric_name, now)
            last_success = self._metric_last_success.get(metric_name)
            reference = last_success or first_seen
            stale_seconds = max((now - reference).total_seconds(), 0.0)

            if stale_seconds >= self._metric_stale_after_seconds:
                if metric_name in self._collection_failure_alerted:
                    continue
                self._collection_failure_alerted.add(metric_name)
                self._collection_failure_since[metric_name] = now
                last_success_at = last_success.isoformat() if last_success else None
                alert_info = {
                    "event": "firing",
                    "rule_name": (
                        f"{METRIC_COLLECTION_ALERT_PREFIX}:{metric_name}"
                    ),
                    "description": (
                        "Metric collection has stopped producing values"
                    ),
                    "severity": AlertSeverity.WARNING.value,
                    "metric_name": metric_name,
                    "current_value": None,
                    "threshold": self._metric_stale_after_seconds,
                    "last_success_at": last_success_at,
                    "stale_seconds": round(stale_seconds, 3),
                    "labels": {"category": "monitoring"},
                    "annotations": {
                        "runbook": (
                            "Check the monitoring queue, beat schedule and "
                            "metric writer"
                        ),
                        "event": "firing",
                    },
                }
                await self._notify_alert_manager(
                    title=f"Alert: metric collection stale ({metric_name})",
                    message=(
                        f"No value for metric {metric_name} for "
                        f"{stale_seconds:.0f}s "
                        f"(threshold {self._metric_stale_after_seconds}s)"
                    ),
                    severity=AlertSeverity.WARNING,
                    labels={"category": "monitoring", "metric": metric_name},
                    annotations={"event": "firing"},
                    dedupe_key=f"metric-collection:{metric_name}",
                    cooldown=0,
                )
                logger.warning(
                    "Metric collection stale for %s: no value for %.0fs "
                    "(threshold %ss)",
                    metric_name,
                    stale_seconds,
                    self._metric_stale_after_seconds,
                )
                alerts.append(alert_info)
                continue

            if metric_name not in self._collection_failure_alerted:
                continue

            # 只有「失效告警之后确实成功读到过值」才算恢复。仅时间窗口回到
            # 阈值内、或从未成功读到值的指标都不发恢复。
            failure_since = self._collection_failure_since.get(metric_name)
            if (
                last_success is None
                or failure_since is None
                or last_success < failure_since
            ):
                continue

            self._collection_failure_alerted.discard(metric_name)
            self._collection_failure_since.pop(metric_name, None)
            last_value = self._metric_last_value.get(metric_name)
            recovery_info = {
                "event": "recovery",
                "rule_name": f"{METRIC_COLLECTION_ALERT_PREFIX}:{metric_name}",
                "description": "Metric collection is producing values again",
                "severity": AlertSeverity.INFO.value,
                "metric_name": metric_name,
                "current_value": last_value,
                "threshold": self._metric_stale_after_seconds,
                "last_success_at": last_success.isoformat(),
                "stale_seconds": 0.0,
                "labels": {"category": "monitoring"},
                "annotations": {
                    "runbook": "No action required",
                    "event": "recovery",
                },
            }
            await self._notify_alert_manager(
                title=f"Resolved: metric collection stale ({metric_name})",
                message=(
                    f"Metric {metric_name} is readable again "
                    f"(value={last_value})"
                ),
                severity=AlertSeverity.INFO,
                labels={"category": "monitoring", "metric": metric_name},
                annotations={"event": "recovery"},
                dedupe_key=f"metric-collection:{metric_name}:recovery",
                cooldown=0,
            )
            logger.info(
                "Metric collection recovered for %s: value=%s",
                metric_name,
                last_value,
            )
            alerts.append(recovery_info)

        return alerts

    def get_rule_states(self) -> Dict[str, Dict[str, Any]]:
        """获取所有规则状态

        Returns:
            Dict: 规则状态
        """
        return {
            name: {
                "is_firing": state.is_firing,
                "firing_since": state.firing_since.isoformat() if state.firing_since else None,
                "last_triggered": state.last_triggered.isoformat() if state.last_triggered else None,
                "last_value": state.last_value,
                "trigger_count": state.trigger_count
            }
            for name, state in self.states.items()
        }


# 预定义的告警规则
def create_default_rules() -> List[AlertRuleConfig]:
    """创建默认告警规则

    Returns:
        List[AlertRuleConfig]: 默认规则列表
    """
    return [
        # 任务失败率告警
        AlertRuleConfig(
            name="task_failure_rate_high",
            description="Task failure rate exceeds threshold",
            rule_type=RuleType.THRESHOLD,
            metric_name="task_failure_rate",
            severity=AlertSeverity.WARNING,
            threshold=0.1,  # 10%
            operator=ComparisonOperator.GT,
            duration=300,
            cooldown=600,
            labels={"category": "task"},
            annotations={"runbook": "Check task logs for errors"}
        ),

        AlertRuleConfig(
            name="task_failure_rate_critical",
            description="Task failure rate is critically high",
            rule_type=RuleType.THRESHOLD,
            metric_name="task_failure_rate",
            severity=AlertSeverity.CRITICAL,
            threshold=0.3,  # 30%
            operator=ComparisonOperator.GT,
            duration=180,
            cooldown=300,
            labels={"category": "task"},
            annotations={"runbook": "Immediate investigation required"}
        ),

        # GPU温度告警
        AlertRuleConfig(
            name="gpu_temperature_high",
            description="GPU temperature exceeds safe threshold",
            rule_type=RuleType.THRESHOLD,
            metric_name="gpu_temperature_max",
            severity=AlertSeverity.WARNING,
            threshold=80.0,  # 80°C
            operator=ComparisonOperator.GT,
            duration=60,
            cooldown=300,
            labels={"category": "gpu"},
            annotations={"runbook": "Check GPU cooling and workload"}
        ),

        AlertRuleConfig(
            name="gpu_temperature_critical",
            description="GPU temperature is critically high",
            rule_type=RuleType.THRESHOLD,
            metric_name="gpu_temperature_max",
            severity=AlertSeverity.CRITICAL,
            threshold=90.0,  # 90°C
            operator=ComparisonOperator.GT,
            duration=30,
            cooldown=120,
            labels={"category": "gpu"},
            annotations={"runbook": "Reduce GPU workload immediately"}
        ),

        # GPU利用率告警
        AlertRuleConfig(
            name="gpu_utilization_high",
            description="GPU utilization is consistently high",
            rule_type=RuleType.THRESHOLD,
            metric_name="gpu_utilization_avg",
            severity=AlertSeverity.INFO,
            threshold=95.0,  # 95%
            operator=ComparisonOperator.GT,
            duration=600,
            cooldown=1800,
            labels={"category": "gpu"},
            annotations={"runbook": "Consider scaling GPU resources"}
        ),

        # GPU内存告警
        AlertRuleConfig(
            name="gpu_memory_high",
            description="GPU memory usage is high",
            rule_type=RuleType.THRESHOLD,
            metric_name="gpu_memory_usage_percent",
            severity=AlertSeverity.WARNING,
            threshold=90.0,  # 90%
            operator=ComparisonOperator.GT,
            duration=120,
            cooldown=600,
            labels={"category": "gpu"},
            annotations={"runbook": "Check for memory leaks or reduce batch sizes"}
        ),

        # 磁盘使用告警
        AlertRuleConfig(
            name="disk_usage_high",
            description="Disk usage exceeds threshold",
            rule_type=RuleType.THRESHOLD,
            metric_name="disk_usage_percent",
            severity=AlertSeverity.WARNING,
            threshold=80.0,  # 80%
            operator=ComparisonOperator.GT,
            duration=300,
            cooldown=1800,
            labels={"category": "storage"},
            annotations={"runbook": "Clean up old files or expand storage"}
        ),

        AlertRuleConfig(
            name="disk_usage_critical",
            description="Disk usage is critically high",
            rule_type=RuleType.THRESHOLD,
            metric_name="disk_usage_percent",
            severity=AlertSeverity.CRITICAL,
            threshold=95.0,  # 95%
            operator=ComparisonOperator.GT,
            duration=60,
            cooldown=600,
            labels={"category": "storage"},
            annotations={"runbook": "Immediate cleanup required"}
        ),

        # Celery队列长度告警
        AlertRuleConfig(
            name="celery_queue_backlog",
            description="Celery queue has significant backlog",
            rule_type=RuleType.THRESHOLD,
            metric_name="celery_queue_length",
            severity=AlertSeverity.WARNING,
            threshold=100,
            operator=ComparisonOperator.GT,
            duration=300,
            cooldown=600,
            labels={"category": "celery"},
            annotations={"runbook": "Scale workers or investigate slow tasks"}
        ),

        AlertRuleConfig(
            name="celery_queue_critical",
            description="Celery queue backlog is critical",
            rule_type=RuleType.THRESHOLD,
            metric_name="celery_queue_length",
            severity=AlertSeverity.CRITICAL,
            threshold=500,
            operator=ComparisonOperator.GT,
            duration=120,
            cooldown=300,
            labels={"category": "celery"},
            annotations={"runbook": "Immediate scaling required"}
        ),

        # API响应时间告警
        AlertRuleConfig(
            name="api_latency_high",
            description="API response time is high",
            rule_type=RuleType.THRESHOLD,
            metric_name="api_latency_p95",
            severity=AlertSeverity.WARNING,
            threshold=1.0,  # 1秒
            operator=ComparisonOperator.GT,
            duration=180,
            cooldown=600,
            labels={"category": "api"},
            annotations={"runbook": "Check database queries and external services"}
        ),

        # 数据库连接池告警
        AlertRuleConfig(
            name="db_connections_high",
            description="Database connection pool usage is high",
            rule_type=RuleType.THRESHOLD,
            metric_name="db_pool_usage_percent",
            severity=AlertSeverity.WARNING,
            threshold=80.0,  # 80%
            operator=ComparisonOperator.GT,
            duration=120,
            cooldown=600,
            labels={"category": "database"},
            annotations={"runbook": "Check for connection leaks or increase pool size"}
        ),

        # Redis内存告警
        AlertRuleConfig(
            name="redis_memory_high",
            description="Redis memory usage is high",
            rule_type=RuleType.THRESHOLD,
            metric_name="redis_memory_usage_percent",
            severity=AlertSeverity.WARNING,
            threshold=80.0,  # 80%
            operator=ComparisonOperator.GT,
            duration=300,
            cooldown=1800,
            labels={"category": "redis"},
            annotations={"runbook": "Review cache policies and eviction settings"}
        ),

        # 错误率告警
        AlertRuleConfig(
            name="error_rate_high",
            description="HTTP error rate exceeds threshold",
            rule_type=RuleType.THRESHOLD,
            metric_name="http_error_rate",
            severity=AlertSeverity.WARNING,
            threshold=0.05,  # 5%
            operator=ComparisonOperator.GT,
            duration=180,
            cooldown=600,
            labels={"category": "api"},
            annotations={"runbook": "Check application logs for errors"}
        ),
    ]


# 告警规则检查函数（用于 Celery 定时任务）
async def check_task_failure_rate() -> float:
    """检查任务失败率

    Returns:
        float: 失败率 (0-1)
    """
    from app.database.session import async_session_factory
    from app.models.tasks import Task, TaskStatus
    from sqlalchemy import select, func
    from datetime import timedelta

    async with async_session_factory() as session:
        # 查询最近1小时的任务
        since = utcnow() - timedelta(hours=1)

        total_query = select(func.count(Task.id)).where(
            Task.created_at >= since
        )
        total_result = await session.execute(total_query)
        total = total_result.scalar() or 0

        if total == 0:
            return 0.0

        failed_query = select(func.count(Task.id)).where(
            Task.created_at >= since,
            Task.status.in_((TaskStatus.FAILURE.value, TaskStatus.TIMEOUT.value)),
        )
        failed_result = await session.execute(failed_query)
        failed = failed_result.scalar() or 0

        return failed / total


async def check_gpu_temperature() -> float:
    """检查GPU最高温度

    Returns:
        float: 最高温度
    """
    from app.gpu.detector import get_gpu_detector

    detector = get_gpu_detector()
    stats = await detector.get_gpu_stats()

    if not stats:
        return 0.0

    return max(s.temperature for s in stats)


def _disk_usage_path() -> str:
    """磁盘检查的挂载点，默认 ``/``，可用 ``DISK_USAGE_CHECK_PATH`` 覆盖。

    离线交付的数据盘（MinIO / PostgreSQL 卷）常挂在独立挂载点，写满风险不在
    根分区上，因此需要能改。优先读 ``settings``（若契约层后续把该配置项正式
    登记到 ``app.config``），其次读同名环境变量；默认值保持 ``/``，既有部署
    行为不变。
    """
    configured = getattr(settings, "DISK_USAGE_CHECK_PATH", None)
    if not configured:
        configured = os.getenv("DISK_USAGE_CHECK_PATH")
    return str(configured or "/")


async def check_disk_usage() -> Optional[float]:
    """检查磁盘使用率（百分比，0~100）。

    返回 ``None`` 表示「无数据」（挂载点不存在、权限不足、总容量为 0 等）。
    规则引擎收到 ``None`` 时既不触发、也不会把正在告警的规则标记为已恢复——
    磁盘写满或挂载丢失恰恰是最该响的时刻，不能把它折算成「用了 0%」而谎报健康。
    """
    import shutil

    path = _disk_usage_path()
    try:
        total, used, _free = shutil.disk_usage(path)
    except Exception:
        logger.warning(
            "读取磁盘使用率失败（挂载点 %s），按「无数据」处理", path, exc_info=True
        )
        return None
    if total <= 0:
        logger.warning("磁盘挂载点 %s 总容量为 0，按「无数据」处理", path)
        return None
    return (used / total) * 100


async def check_celery_queue_length() -> Optional[int]:
    """检查Celery队列长度

    Returns:
        Optional[int]: 队列长度；指标键缺失或缓存不可用时返回 ``None``，
        表示「无数据」。不能把这两种情况折算成 ``0``——``0`` 是「队列为空」
        的正常读数，会把告警规则误判为健康（Q-11a）。
    """
    from app.cache.factory import get_cache_backend

    cache = get_cache_backend()
    try:
        # 尝试从Redis获取队列长度
        length = await cache.get("celery:queue:default:length")
    except Exception:
        logger.warning("读取 Celery 队列长度失败，按「无数据」处理", exc_info=True)
        return None

    if length is None:
        return None
    try:
        return int(length)
    except (TypeError, ValueError):
        logger.warning("Celery 队列长度取值非法（%r），按「无数据」处理", length)
        return None


# 全局规则引擎实例
_rule_engine: Optional[AlertRuleEngine] = None


def get_rule_engine() -> AlertRuleEngine:
    """获取告警规则引擎单例

    Returns:
        AlertRuleEngine: 规则引擎实例
    """
    global _rule_engine
    if _rule_engine is None:
        _rule_engine = AlertRuleEngine(alert_manager=get_alert_manager())

        # 注册默认规则
        for rule in create_default_rules():
            _rule_engine.register_rule(rule)

        # 注册指标提供者
        _rule_engine.register_metric_provider("task_failure_rate", check_task_failure_rate)
        _rule_engine.register_metric_provider("gpu_temperature_max", check_gpu_temperature)
        _rule_engine.register_metric_provider("disk_usage_percent", check_disk_usage)
        _rule_engine.register_metric_provider("celery_queue_length", check_celery_queue_length)

    return _rule_engine


async def run_alert_checks() -> List[Dict[str, Any]]:
    """运行所有告警检查

    Returns:
        List[Dict]: 触发的告警列表
    """
    engine = get_rule_engine()
    return await engine.check_all_rules()
