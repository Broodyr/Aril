import { nextTick, onMounted, Ref, watch } from 'vue';

/** Fork: brings a message on a send screen into view, also when it changes: what
 * the user has to read may not wait below the edge. */
export const useInView = (
  element: Ref<HTMLElement | undefined>,
  text: () => string,
) => {
  const show = async () => {
    await nextTick();
    if (text()) element.value?.scrollIntoView?.({ block: 'nearest' });
  };
  onMounted(show);
  watch(text, show);
};
