/**
 * WordPressService.gs
 * WordPress に「下書き」として記事を送る処理と、送信ログを書く処理
 */

// 【安全策1】投稿の状態は「下書き（draft）」に固定します。
// 設定シートやスクリプトプロパティからは変えられないよう、あえてコードに直接書いています。
// ※ ここを 'publish' などに変えると自動公開になってしまうため、絶対に変えないでください
const WP_POST_STATUS = 'draft';

/**
 * スクリプトプロパティから WordPress の接続情報を読み取ります。
 * @param {boolean} required true のとき、足りない項目があればエラーにする
 * @return {{siteUrl:string, username:string, appPassword:string}}
 */
function getWpSettings_(required) {
  const props = PropertiesService.getScriptProperties();
  const settings = {
    // URLの最後の「/」は取り除いておく（https://example.com/ → https://example.com）
    siteUrl: (props.getProperty(WP_PROPS.SITE_URL) || '').trim().replace(/\/+$/, ''),
    username: (props.getProperty(WP_PROPS.USERNAME) || '').trim(),
    appPassword: (props.getProperty(WP_PROPS.APP_PASSWORD) || '').trim(),
  };

  if (required) {
    const missing = [];
    if (!settings.siteUrl) missing.push(WP_PROPS.SITE_URL);
    if (!settings.username) missing.push(WP_PROPS.USERNAME);
    if (!settings.appPassword) missing.push(WP_PROPS.APP_PASSWORD);
    if (missing.length) {
      throw new Error(`WordPressの設定が足りません。スクリプトプロパティに ${missing.join('、')} を追加してください。`);
    }
    // 【なぜ https だけにするか】http:// は通信が暗号化されないため、
    // ユーザー名とアプリケーションパスワードが途中で読み取られるおそれがあるからです
    if (!/^https:\/\//.test(settings.siteUrl)) {
      throw new Error(`${WP_PROPS.SITE_URL} は https:// から始まるURLで入力してください（http:// はパスワードが暗号化されずに送られるため使えません）。`);
    }
  }
  return settings;
}

/**
 * 投稿を作る窓口（エンドポイント）のURLを返します。
 * 【なぜ ?rest_route= を使うか】WordPressの「パーマリンク設定」に関係なく、
 *  どのサイトでも同じURLで届くためです（/wp-json/ は設定によっては使えません）
 */
function getPostsEndpoint_(siteUrl) {
  return `${siteUrl}/?rest_route=/wp/v2/posts`;
}

/**
 * WordPress に送る内容を組み立てます。
 */
function buildPostPayload_(article) {
  return {
    title: article.title,
    content: article.body,   // 本文（HTML）
    excerpt: article.meta,   // 抜粋（メタディスクリプションを入れる）
    status: WP_POST_STATUS,  // 必ず下書き
  };
}

/**
 * 【安全策2】送る前に、状態が下書きになっているか確かめます。
 */
function assertDraft_(payload) {
  if (payload.status !== 'draft') {
    throw new Error(`安全のため送信を止めました：投稿の状態が下書き（draft）ではありません（${payload.status}）。`);
  }
}

/**
 * WordPress に下書きとして送ります。
 * ※ 保存後の状態（status）の確認は、投稿IDをシートに書いたあとで呼び出し元が行います
 * @return {{id:number, editUrl:string, status:string}}
 */
function sendDraftToWordPress_(settings, payload) {
  assertDraft_(payload);

  // 【認証のしくみ】「ユーザー名:アプリケーションパスワード」をBase64という形に変換して送ります
  const token = Utilities.base64Encode(`${settings.username}:${settings.appPassword}`, Utilities.Charset.UTF_8);

  let response;
  try {
    response = UrlFetchApp.fetch(getPostsEndpoint_(settings.siteUrl), {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: `Basic ${token}` },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
  } catch (e) {
    throw new Error(`WordPressに接続できませんでした。サイトのURLが正しいか、サイトが動いているか確認してください。詳細：${e.message}`);
  }

  const code = response.getResponseCode();
  let data;
  try {
    data = JSON.parse(response.getContentText());
  } catch (e) {
    throw new Error(`WordPressから読めない返事が来ました（コード${code}）。サイトのURLが正しいか確認してください。`);
  }

  if (code !== 201 && code !== 200) {
    throw new Error(explainWpError_(code, data));
  }

  const editUrl = `${settings.siteUrl}/wp-admin/post.php?post=${data.id}&action=edit`;
  return { id: data.id, editUrl: editUrl, status: data.status };
}

/**
 * 送信内容を Apps Script の実行ログ（Logger.log）に出します。
 * 「実行数」画面から確認できます。
 * ※ パスワードやAPIキーは渡さないこと
 */
function logPayload_(mode, article, url, payload) {
  Logger.log(`【${mode}】${article.row}行目：${article.keyword}`);
  Logger.log(`送り先：${url}`);
  Logger.log(`送信内容：\n${JSON.stringify(payload, null, 2)}`);
}

/**
 * WordPress のエラーを、日本語の分かりやすい説明に直します。
 */
function explainWpError_(code, data) {
  const wpCode = (data && data.code) || '';
  const detail = (data && data.message) || '';
  if (code === 401) return 'WordPressのユーザー名かアプリケーションパスワードが違います。スクリプトプロパティを確認してください（ログイン用のパスワードではなく、アプリケーションパスワードを使います）。';
  if (code === 403) return 'WordPressに投稿する権限がないか、サーバーのセキュリティ機能に止められました。投稿者以上の権限があるユーザーか確認してください。';
  if (code === 404 || wpCode === 'rest_no_route') return 'WordPressの投稿窓口が見つかりません。サイトのURLが正しいか、REST APIを止めるプラグインが入っていないか確認してください。';
  if (code >= 500) return `WordPressのサーバーで問題が起きました（コード${code}）。少し待ってからもう一度試してください。`;
  return `WordPressでエラーが起きました（コード${code}／${wpCode}）。詳細：${detail}`;
}

/**
 * 送信ログシートに1行書き足します。
 * ※ パスワードやAPIキーは、ここには絶対に渡さないこと（ログはシートを見られる人全員に見えます）
 */
function appendSendLog_(mode, article, url, payload, result) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET_NAME);
  if (!sheet) {
    throw new Error(`「${LOG_SHEET_NAME}」シートがありません。「記事生成 → シートを初期設定する」を実行してください。`);
  }
  let json = JSON.stringify(payload, null, 2); // null, 2 で改行と字下げを入れて読みやすくする
  if (json.length > LOG_MAX_CHARS) {
    json = json.slice(0, LOG_MAX_CHARS) + '\n…（長いため省略）';
  }
  sheet.appendRow([
    new Date(),
    mode,
    `${article.row}行目：${article.keyword}`,
    url,
    json,
    result,
  ]);
}
