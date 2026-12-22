import { relay, ScriptRuntime } from '@/libs/messenger/content';

declare const chrome: { runtime: ScriptRuntime };
relay(window, chrome.runtime);
