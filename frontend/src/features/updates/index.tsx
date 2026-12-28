import type { Contributions } from '../../contributions';
import { UpdatesSection } from './parts';
import './updates.css';

// Trouply's own updates, from the releases of its GitHub repository.
export { UpdateButton } from './parts';

export const contributions: Contributions = {
  settingsSections: [{ id: 'updates', title: 'Updates', render: () => <UpdatesSection /> }],
};
