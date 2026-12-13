import catalog from './template-catalog.json' with { type: 'json' };
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { nativeProjectConfig, pluginRoot, gsapFile } from './hyperframes.ts';

export const welcomeTemplateId = 'openmotion-welcome';
// Brand resources and third-party dependencies retain their maintained sources.
// Materialized projects receive private, portable copies they can edit freely.
export const welcomeSharedAssets = [
  ['packages/design-system/brand/loading-mark.svg', 'assets/brand-mark.svg'],
  ['packages/design-system/fonts/AlbertSans-VariableFont_wght.ttf', 'assets/fonts/AlbertSans.ttf'],
  ['packages/design-system/fonts/Albert-Sans-OFL.txt', 'assets/fonts/Albert-Sans-OFL.txt'],
  ['packages/design-system/opendesign-logo-SOURCE.md', 'assets/brand-NOTICE.md'],
  ['template-library/fonts/libre-baskerville-f5bc4341f15d.ttf', 'assets/fonts/serif.ttf'],
  ['template-library/fonts/libre-baskerville-OFL.txt', 'assets/fonts/Libre-Baskerville-OFL.txt'],

] as const;

export const templates = catalog.map(template => ({
  ...template,
  author: template.id === welcomeTemplateId ? 'OpenMotion' : 'Hyperframes',
  poster: '/api/templates/' + template.id + '/poster',
  source: template.id === welcomeTemplateId ? 'https://github.com/nexu-io/openmotion/tree/main/template-library/openmotion-welcome'
    : 'https://github.com/heygen-com/hyperframes/tree/3baf81f9a92615507f76fe8de33e489034ee77ec/registry/examples/' + template.id,
}));

export function findTemplate(id: string) {
  const template = templates.find(item => item.id === id);
  if (!template) throw new Error('模板不存在');
  return template;
}

export async function copyTemplate(id: string, directory: string) {
  findTemplate(id);
  const source = path.join(pluginRoot, 'template-library', id);
  const manifest = JSON.parse(await readFile(path.join(source, 'registry-item.json'), 'utf8'));
  for (const file of manifest.files) {
    const target = path.join(directory, file.target);
    await mkdir(path.dirname(target), { recursive: true });
    const input = file.path.startsWith('vendor/fonts/')
      ? path.join(pluginRoot, 'template-library', 'fonts', path.basename(file.path))
      : path.join(source, file.path);
    await copyFile(input, target);
  }
  if (id === welcomeTemplateId) {
    const three = new URL('./', import.meta.resolve('three'));
    await copyFile(new URL('three.min.js', three), path.join(directory, 'assets/three.min.js'));
    await copyFile(new URL('../LICENSE', three), path.join(directory, 'assets/three-LICENSE.txt'));
    for (const [sourcePath, targetPath] of welcomeSharedAssets) {
      const target = path.join(directory, targetPath);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(pluginRoot, sourcePath), target);
    }
  }
  await mkdir(path.join(directory, 'assets'), { recursive: true });
  await copyFile(gsapFile, path.join(directory, 'assets/gsap.min.js'));
  await copyFile(path.join(pluginRoot, 'template-library/GSAP-LICENSE.txt'), path.join(directory, 'assets/GSAP-LICENSE.txt'));
  await cp(path.join(pluginRoot, 'template-library/LICENSE'), path.join(directory, 'LICENSE'));
  if (id !== welcomeTemplateId) await cp(path.join(pluginRoot, 'template-library/NOTICE.md'), path.join(directory, 'NOTICE.md'));
  await writeFile(path.join(directory, 'hyperframes.json'), JSON.stringify(nativeProjectConfig, null, 2));
}
