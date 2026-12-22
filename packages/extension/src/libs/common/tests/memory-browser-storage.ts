import { Storage } from '@enkryptcom/storage';
import { MemoryStorage } from '@enkryptcom/utils';

// Stands in for BrowserStorage in tests: the real storage code over memory.
//   vi.mock('@/libs/common/browser-storage', () =>
//     import('@/libs/common/tests/memory-browser-storage'));

const area = new MemoryStorage();

export default class extends Storage {
  constructor(namespace: string) {
    super(namespace, { storage: area });
  }
}

/** what is stored under a namespace's key, or undefined */
export const stored = async (namespace: string, key: string) => {
  const entry = `${namespace}/${key}`;
  return (await area.get(entry))[entry];
};
/** `<namespace>/<key>` of everything stored */
export const storedKeys = async () =>
  (await area.keys()).filter(key => !key.endsWith(':layout'));
export const clearStored = () => area.clear();
