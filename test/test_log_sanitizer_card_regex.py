"""Regression tests for bank-card masking not corrupting UUIDs."""

from app.logging.sanitizer import LogSanitizer


def test_card_pattern_still_masks_real_card_numbers() -> None:
    sanitizer = LogSanitizer()

    assert sanitizer.sanitize("card=4111-1111-1111-1111") == "card=[CARD:***]"
    assert sanitizer.sanitize("card=6222 0202 0001 1234") == "card=[CARD:***]"
    assert sanitizer.sanitize("card=6222020200011234") == "card=[CARD:***]"


def test_card_pattern_does_not_mask_numeric_uuid_prefixes() -> None:
    sanitizer = LogSanitizer()

    uuid_value = "03457735-6593-4903-9bf7-a06529a27cfe"
    assert sanitizer.sanitize(uuid_value) == uuid_value
    assert sanitizer.sanitize({"project_id": uuid_value})["project_id"] == uuid_value
