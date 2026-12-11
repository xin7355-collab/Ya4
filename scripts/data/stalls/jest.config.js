// 只執行攤位清單轉檔 build-stalls.gen.ts（npm run data:stalls）；其他設定沿用 package.json 的 jest
// （jest-expo、@/ 對應、jest.setup.ts），和 App 的單元測試用同一套 normalizeZh 與 CSV 解析。
const base = require('../../../package.json').jest;

module.exports = {
  ...base,
  rootDir: '../../..',
  testMatch: ['<rootDir>/scripts/data/stalls/build-stalls.gen.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
