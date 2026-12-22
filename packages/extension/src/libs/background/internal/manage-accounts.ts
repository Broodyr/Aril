import type KeyRingBase from '@/libs/keyring/keyring';
import { InternalMethods, InternalOnMessageResponse } from '@/types/messenger';
import { Errors, KeyPairAdd, RPCRequestType } from '@enkryptcom/types';
import respond from './respond';

const assertText = (...values: unknown[]) => {
  if (!values.every(value => typeof value === 'string' && value))
    throw new Error('background: invalid params');
};
const assertUnlocked = (keyring: KeyRingBase) => {
  if (keyring.isLocked()) throw new Error(Errors.KeyringErrors.Locked);
};

/** Imports, renames or deletes an account, or reveals the phrase. */
const manageAccounts = (
  keyring: KeyRingBase,
  { method, params = [] }: RPCRequestType,
): Promise<InternalOnMessageResponse> =>
  respond(async () => {
    switch (method) {
      case InternalMethods.importAccount: {
        const [account, password] = params as [KeyPairAdd, string];
        assertText(
          account?.address,
          account.name,
          account.privateKey,
          account.publicKey,
          account.signerType,
          password,
        );
        // the import checks the password too
        if (keyring.isLocked()) await keyring.unlock(password);
        await keyring.addKeyPair(
          {
            address: account.address,
            name: account.name,
            privateKey: account.privateKey,
            publicKey: account.publicKey,
            signerType: account.signerType,
          },
          password,
        );
        return;
      }
      case InternalMethods.renameAccount: {
        const [address, name] = params as [string, string];
        assertText(address, name);
        assertUnlocked(keyring);
        await keyring.renameAccount(address, name);
        return;
      }
      case InternalMethods.deleteAccount: {
        const [address] = params as [string];
        assertText(address);
        assertUnlocked(keyring);
        await keyring.deleteAccount(address);
        return;
      }
      case InternalMethods.revealPhrase: {
        const [password] = params as [string];
        assertText(password);
        return keyring.getMnemonic(password);
      }
      default:
        throw new Error(`background: unknown method: ${method}`);
    }
  });

export default manageAccounts;
