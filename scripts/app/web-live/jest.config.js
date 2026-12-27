// 只執行 build-site.run.ts（npm run app:web-live）；其他設定沿用 package.json 的 jest（jest-expo、@/ 對應、jest.setup.ts），
// 用的就是 App 自己的讀取程式與分享文字。
const base = require('../../../package.json').jest;

module.exports = {
  ...base,
  rootDir: '../../..',
  testMatch: ['<rootDir>/scripts/app/web-live/build-site.run.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
