module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src/main/services'],
  testMatch: ['**/*.test.ts'],
  clearMocks: true,
  restoreMocks: true,
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json' }]
  }
};
