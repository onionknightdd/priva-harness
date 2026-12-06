import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { compileA2uiSource } from '../../../src/core/a2ui/compiler.js'
import { salesDashboardSource } from './sales-dashboard.source.js'
import { formActionSource } from './form-action.source.js'
import { allChartsSource } from './all-charts.source.js'
import { rootTableSource } from './root-table.source.js'
import { tabsSource } from './tabs.source.js'
import { mediaSource } from './media.source.js'
import { gallerySource } from './gallery.source.js'
import { diagramsSource } from './diagrams.source.js'

for (const [name, source] of Object.entries({ 'sales-dashboard': salesDashboardSource, 'form-action': formActionSource, 'all-charts': allChartsSource, 'root-table': rootTableSource, tabs: tabsSource, media: mediaSource, gallery: gallerySource, diagrams: diagramsSource })) {
  const target = fileURLToPath(new URL(`../../../../../../agent-ui/tests/fixtures/a2ui/${name}.json`, import.meta.url))
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify(compileA2uiSource(source), null, 2)}\n`)
  writeFileSync(target.replace(/\.json$/u, '.a2ui'), `${source}\n`)
}
