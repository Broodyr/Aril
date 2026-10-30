const BACKUP_URL = 'https://backupstore.enkrypt.com/';
const HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
};
// Fork: no cloud backups. Upstream uploaded account names and derivation
// paths to backupstore.enkrypt.com and looked them up on every restore.
const BACKUPS_DISABLED = true;
export { BACKUP_URL, HEADERS, BACKUPS_DISABLED };
