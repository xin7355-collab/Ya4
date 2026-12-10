// 只執行全國轉檔 build-national.gen.ts（npm run data:national）；其他設定沿用 package.json 的 jest
// （jest-expo、@/ 對應、jest.setup.ts），和 App 的單元測試用同一套匯入檢查。
const base = require('../../../package.json').jest;

module.exports = {
  ...base,
  rootDir: '../../..',
  testMatch: ['<rootDir>/scripts/data/national/build-national.gen.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
