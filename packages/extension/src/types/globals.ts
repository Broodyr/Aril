import { PageSettingsType } from '@/libs/settings-state/types';

export interface EnkryptWindow {
  enkrypt: {
    providers: {
      [key: string]: any;
    };
    settings: PageSettingsType;
  };
  unisat?: any;
  [key: string]: any;
}
