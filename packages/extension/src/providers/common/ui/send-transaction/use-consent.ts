import { computed, ref } from 'vue';

/** Fork: something unusual about a send, which the user has to agree to first.
 * Agreeing counts for this very text: another one has to be agreed to anew. */
export const useConsent = (text: () => string) => {
  const agreedTo = ref('');
  return computed({
    get: () => !text() || agreedTo.value === text(),
    set: isAgreed => {
      agreedTo.value = isAgreed ? text() : '';
    },
  });
};
