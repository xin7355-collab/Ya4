// 只執行寫入包產生器 make-bundle.gen.ts（npm run data:bundle）；其他設定沿用 package.json 的 jest
// （jest-expo、@/ 對應、jest.setup.ts），和 App 的單元測試用同一套匯入檢查。
const base = require('../../../package.json').jest;

module.exports = {
  ...base,
  rootDir: '../../..',
  testMatch: ['<rootDir>/scripts/data/bundle/make-bundle.gen.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
