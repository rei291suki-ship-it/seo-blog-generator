/**
 * Config.gs
 * 設定をまとめる場所（列番号・ステータス名・シート名など）
 *
 * 【なぜまとめるか】
 * 列番号をコードのあちこちに直接書くと、列を1つ足しただけで全部直す必要が出ます。
 * ここに集めておけば、変更はこのファイルだけで済みます。
 */

const SHEET_NAME = '記事管理';
const HEADER_ROW = 1; // 1行目は見出し

// 列番号（A列=1, B列=2 …）
const COL = {
  KEYWORD: 1,      // A：キーワード
  SUB_KEYWORD: 2,  // B：サブキーワード（カンマ区切り）
  STATUS: 3,       // C：ステータス
  TITLE: 4,        // D：タイトル
  META: 5,         // E：メタディスクリプション
  BODY: 6,         // F：記事本文
  UPDATED_AT: 7,   // G：更新日時
  ERROR: 8,        // H：エラー内容
  WP_POST_ID: 9,   // I：WordPress投稿ID（STEP 3）
  WP_URL: 10,      // J：WordPress下書きURL（STEP 3）
};

const HEADERS = [
  'キーワード', 'サブキーワード', 'ステータス', 'タイトル', 'メタディスクリプション',
  '記事本文', '更新日時', 'エラー内容', 'WordPress投稿ID', 'WordPress下書きURL',
];

// ============================================================
// STEP 2：Claude API の設定
// ============================================================

// お手本記事を置くシート（A2セルに本文を貼り付ける）
const SAMPLE_SHEET_NAME = 'サンプル記事';

// APIキーを保存しているスクリプトプロパティの名前
// 【なぜ名前だけ書くか】キー本体をコードに書くと、コードを見た人に漏れてしまうためです
const API_KEY_PROPERTY = 'ANTHROPIC_API_KEY';

const CLAUDE = {
  URL: 'https://api.anthropic.com/v1/messages',
  API_VERSION: '2026-10-21',
  MODEL: 'claude-opus-5-5', // 安くしたいときは 'claude-sonnet-5-5'（料金およそ半分）
  MAX_TOKENS: 16000,        // 1回で返ってくる文章の上限。少なすぎると記事が途中で切れる
  EFFORT: 'high',           // 考える深さ（low / medium / high）
};

// 記事の文字数の目安（Claudeへの指示に使う）
const ARTICLE = {
  TITLE_LENGTH: '30〜35文字',
  META_LENGTH: '110〜120文字',
  BODY_LENGTH: '3000文字前後',
};

// 1回の実行で処理できる行数の上限
// 【なぜ制限するか】GASは1回の実行が6分を超えると強制終了されます。
// 1記事に1〜2分かかることがあるため、3行までにしています
const MAX_ROWS_PER_RUN = 3;

// ============================================================
// STEP 3：WordPress の設定
// ============================================================

// WordPress の接続情報を保存しているスクリプトプロパティの名前
// （中身はコードに書かず、スクリプトプロパティに保存します）
const WP_PROPS = {
  SITE_URL: 'WP_SITE_URL',         // 例：https://example.com
  USERNAME: 'WP_USERNAME',         // WordPress のユーザー名
  APP_PASSWORD: 'WP_APP_PASSWORD', // アプリケーションパスワード
};

// 送信ログを書くシート
const LOG_SHEET_NAME = '送信ログ';
const LOG_HEADERS = ['日時', 'モード', '行・キーワード', '送り先URL', '送った内容', '結果'];

// 1つのセルに入る文字数には上限（50,000文字）があるため、ログはこの長さで切る
const LOG_MAX_CHARS = 45000;

const STATUS = {
  PENDING: '未処理',
  PROCESSING: '生成中',
  DONE: '生成完了',
  ERROR: 'エラー',
  DRAFTED: '下書き投稿済み', // STEP 3 で使用
};
