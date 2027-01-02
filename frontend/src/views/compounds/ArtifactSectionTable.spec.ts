import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import ArtifactSectionTable from './ArtifactSectionTable.vue'
import type { ArtifactDisplayRow } from './artifact-row-utils'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

const tableColumns = [
  { title: 'Name', dataIndex: 'name', key: 'name' },
  { title: 'Actions', key: 'actions' },
]

function makeRow(input: {
  artifactId: string
  versionId: string
  filename: string
  sizeBytes?: number
}): ArtifactDisplayRow {
  const version = {
    id: input.versionId,
    version: 2,
    filename: input.filename,
    size_bytes: input.sizeBytes ?? 1024,
    sha256: 'abc',
    status: 'available',
    created_at: '2027-01-02T00:00:00Z',
  }
  const artifact = {
    id: input.artifactId,
    project_id: 'proj-egfr',
    artifact_type: 'protein_structure',
    semantic_type: 'protein_structure@1',
    name: input.filename,
    latest_version: version,
    created_at: '2027-01-02T00:00:00Z',
    updated_at: '2027-01-02T00:00:00Z',
  }
  return {
    rowKey: `${input.artifactId}:${input.versionId}`,
    artifact,
    version,
    historyVersions: [],
    name: artifact.name,
    artifact_type: artifact.artifact_type,
    created_at: version.created_at,
  }
}

const stubs = {
  ATable: {
    props: ['columns', 'dataSource', 'rowClassName'],
    template: `
      <table>
        <tr
          v-for="record in dataSource"
          :key="record.rowKey"
          :data-row-id="record.artifact.id"
          :class="typeof rowClassName === 'function' ? rowClassName(record) : ''"
        >
          <td v-for="column in columns" :key="column.key">
            <slot name="bodyCell" :column="column" :record="record" />
          </td>
        </tr>
      </table>
    `,
  },
  ASpace: { template: '<div><slot /></div>' },
  AButton: { template: '<button><slot /></button>' },
  ATag: { template: '<span><slot /></span>' },
  RouterLink: { props: ['to'], template: '<a :to="to"><slot /></a>' },
}

describe('ArtifactSectionTable 3D viewer quick link', () => {
  it('结构文件链接携带 project_id、artifact_id 与 version_id，空文件和非结构文件不展示入口', () => {
    const wrapper = mount(ArtifactSectionTable, {
      props: {
        items: [
          makeRow({ artifactId: 'art-pdb', versionId: 'ver-2', filename: 'receptor.pdb' }),
          makeRow({ artifactId: 'art-empty', versionId: 'ver-0', filename: 'empty.pdb', sizeBytes: 0 }),
          makeRow({ artifactId: 'art-csv', versionId: 'ver-3', filename: 'scores.csv' }),
        ],
        columns: tableColumns,
        canWrite: false,
        projectId: 'proj-egfr',
        expandedFilesRowKeys: {},
        artifactTypeLabel: type => type,
        rowMoleculeCount: () => 0,
      },
      global: { stubs },
    })

    const links = wrapper.findAll('[data-testid="assets-open-viewer-link"]')
    expect(links).toHaveLength(1)
    expect(links[0]?.attributes('to')).toBe(
      '/viewer?project_id=proj-egfr&artifact_id=art-pdb&version_id=ver-2'
    )
  })

  it('高亮指定的 artifact_id 与 version_id 命中行', () => {
    const wrapper = mount(ArtifactSectionTable, {
      props: {
        items: [
          makeRow({ artifactId: 'art-pdb', versionId: 'ver-2', filename: 'receptor.pdb' }),
          makeRow({ artifactId: 'art-sdf', versionId: 'ver-5', filename: 'ligand.sdf' }),
        ],
        columns: tableColumns,
        canWrite: false,
        projectId: 'proj-egfr',
        highlightedArtifactId: 'art-sdf',
        highlightedVersionId: 'ver-5',
        expandedFilesRowKeys: {},
        artifactTypeLabel: type => type,
        rowMoleculeCount: () => 0,
      },
      global: { stubs },
    })

    expect(wrapper.get('tr[data-row-id="art-sdf"]').classes()).toContain('artifact-row--highlighted')
    expect(wrapper.get('tr[data-row-id="art-pdb"]').classes()).not.toContain('artifact-row--highlighted')
  })
})
