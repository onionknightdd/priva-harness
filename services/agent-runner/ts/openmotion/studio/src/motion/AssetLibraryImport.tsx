import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { IconButton } from 'open-design-ui/icon-button';
import { Menu, MenuItem } from '../components/ui/Menu';

export function AssetImportMenu({ importing, onUpload }: { importing: boolean; onUpload: () => void }) {
  const { t } = useI18n();
  return (
    <Menu tooltip={t(importing ? 'Importing…' : 'Import media')} modal={false} align="end" aria-label={t('Import media')} className="om-menu-panel" trigger={
      <IconButton type="button" className="shrink-0" disabled={importing} aria-busy={importing} aria-label={t(importing ? 'Importing…' : 'Import media')}
        icon={<RemixIcon name={importing ? 'loader-4-line' : 'upload-2-line'} size={16} className={importing ? 'animate-spin motion-reduce:animate-none' : undefined} />} />
    }>
      <MenuItem onClick={onUpload}><span className="om-menu-label"><RemixIcon name="upload-2-line" size={16} />{t('Upload from computer')}</span></MenuItem>
    </Menu>
  );
}
