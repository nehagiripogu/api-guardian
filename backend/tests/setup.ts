import { TEST_ENV } from './helpers/test-env';

// Runs before each test file's imports, so src/lib/config.ts sees these values
// (dotenv never overrides variables that are already set).
Object.assign(process.env, TEST_ENV);
