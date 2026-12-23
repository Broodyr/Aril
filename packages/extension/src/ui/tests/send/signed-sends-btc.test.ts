import { describe } from 'vitest';
import './harness';
import { ordinarySends } from './ordinary-sends';
import { compareWithRecording } from './recording';

describe('Bitcoin', () => compareWithRecording(ordinarySends.btc()));
describe('other coins', () => compareWithRecording(ordinarySends.otherCoins()));
