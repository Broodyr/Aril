import { onMounted, reactive, ref, Ref, UnwrapNestedRefs } from 'vue';
import sendUsingInternalMessengers from '@/libs/messenger/internal-messenger';
import { ProviderRPCRequest, ProviderRequestOptions } from '@/types/provider';
import { InternalOnMessageResponse } from '@/types/messenger';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import type { WindowPromiseType } from '@/types/ui';
import { getCustomError, toProviderError } from '@/libs/error';
import { RPCRequestType } from '@enkryptcom/types';
import { currentRequest } from './popup';

/** Fork: a popup's answer is a result or a proper error, whatever it was
 * resolved with. A thrown error used to arrive as an empty answer. */
export const toAnswer = (answer: unknown): InternalOnMessageResponse => {
  const { result, error } = (answer ?? {}) as InternalOnMessageResponse;
  if (typeof result === 'string' && !error) return { result };
  return { error: toProviderError(answer) };
};

export default (paramCount: number): Promise<WindowPromiseType> => {
  let PromResolve: (val: WindowPromiseType) => void;
  const RetPromise: Promise<WindowPromiseType> = new Promise(resolve => {
    PromResolve = resolve;
  });
  const options: UnwrapNestedRefs<ProviderRequestOptions> = reactive({
    url: '',
    origin: '',
    site: '',
    faviconURL: '',
    title: '',
    tabId: 0,
  });
  const PromiseResolve: Ref<(res: InternalOnMessageResponse) => void> = ref(
    () => {
      throw 'window-promise-handler: not implemented';
    },
  );
  const Request: Ref<ProviderRPCRequest> = ref({ method: '', value: '' });
  const KeyRing: PublicKeyRing = new PublicKeyRing();

  const sendToBackground = (
    req: RPCRequestType,
  ): Promise<InternalOnMessageResponse> => {
    return sendUsingInternalMessengers(req).then(response => {
      if (response.error) return response;
      else
        return {
          result: JSON.parse(response.result as string),
        };
    });
  };
  onMounted(() => {
    const current = currentRequest();
    if (!current) return;
    const RPCRequest = JSON.parse(current.message) as ProviderRPCRequest;
    if (paramCount > 0 && RPCRequest.params?.length !== paramCount) {
      current.answer({
        error: getCustomError(
          'window-promise-handler: invalid number of params',
        ),
      });
      return;
    }
    Object.assign(options, RPCRequest.options);
    Request.value = RPCRequest;
    PromiseResolve.value = answer => current.answer(toAnswer(answer));
    const IfClosed = (answer: InternalOnMessageResponse) =>
      current.ifClosed(toAnswer(answer));
    PromResolve({
      KeyRing,
      Request,
      options,
      sendToBackground,
      Resolve: PromiseResolve,
      IfClosed,
    });
  });
  return RetPromise;
};
