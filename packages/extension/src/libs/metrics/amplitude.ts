// Fork: telemetry is removed. This keeps upstream's Metrics interface so the
// track* helpers in ./index.ts stay unchanged, but nothing is collected or sent.
class Metrics {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  track(_event: string, _options: Record<string, unknown>) {}
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  setOptOut(_val: boolean) {}
}

export default Metrics;
