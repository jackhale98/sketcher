import { SCHEMA_VERSION } from '@mechsketch/schema/constants';

export const build = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  builtAt: __APP_BUILD_TIME__,
  schemaVersion: SCHEMA_VERSION,
  milestone: 'M7',
} as const;
