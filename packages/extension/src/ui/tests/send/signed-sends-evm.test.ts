import './harness';
import { ordinarySends } from './ordinary-sends';
import { compareWithRecording } from './recording';

compareWithRecording(ordinarySends.evm());
