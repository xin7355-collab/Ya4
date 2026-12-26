// 只執行推送前檢查 check-live-api.run.ts（npm run app:check-api）；其他設定沿用 package.json 的 jest
// （jest-expo、@/ 對應、jest.setup.ts），用的就是 App 自己的讀取程式。
const base = require('../../../package.json').jest;

module.exports = {
  ...base,
  rootDir: '../../..',
  testMatch: ['<rootDir>/scripts/app/live-api/check-live-api.run.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
