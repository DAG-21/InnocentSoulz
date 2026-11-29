module.exports = {
  preset: 'jest-expo',
  // The first render of the router tree is slow while Babel warms its cache.
  testTimeout: 30000,
  testMatch: ['<rootDir>/__tests__/**/*.test.ts?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/__tests__/integration/'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/$1' },
};
