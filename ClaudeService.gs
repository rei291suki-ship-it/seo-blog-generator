/**
 * ClaudeService.gs
 * Claude API を呼んで、記事（タイトル・メタディスクリプション・本文）を作る処理
 */

/**
 * 記事を1本作ります。
 * @param {string} keyword メインキーワード
 * @param {string[]} subKeywords サブキーワード
 * @param {string} sampleArticle お手本記事
 * @return {{title:string, meta:string, body:string}}
 */
function createArticle_(keyword, subKeywords, sampleArticle) {
  const apiKey = getApiKey_();
  const payload = buildRequest_(keyword, subKeywords, sampleArticle);
  const data = callClaude_(apiKey, payload);
  return parseArticle_(data);
}

/**
 * スクリプトプロパティから API キーを読み取ります。
 * 【なぜここに保存するか】コードやシートに書かないので、共有しても他の人に見えません
 */
function getApiKey_() {
  const key = PropertiesService.getScriptProperties().getProperty(API_KEY_PROPERTY);
  if (!key) {
    throw new Error(`APIキーが見つかりません。Apps Scriptの「プロジェクトの設定 → スクリプト プロパティ」に ${API_KEY_PROPERTY} を追加してください。`);
  }
  return key.trim();
}

/**
 * Claude に送る内容を組み立てます。
 */
function buildRequest_(keyword, subKeywords, sampleArticle) {
  // system：Claude の「役割」と「守ってほしいルール」
  const system = [
    'あなたは日本語のSEOに詳しいプロのブログライターです。',
    '読者の疑問に正確かつ分かりやすく答える、検索上位を狙える記事を書いてください。',
    '',
    '# ルール',
    `- タイトル：${ARTICLE.TITLE_LENGTH}。メインキーワードをなるべく前半に入れる`,
    `- メタディスクリプション：${ARTICLE.META_LENGTH}。検索結果で読みたくなる要約にする`,
    `- 本文：${ARTICLE.BODY_LENGTH}。見出しは <h2> と <h3>、段落は <p>、箇条書きは <ul><li> のHTMLで書く`,
    '- 本文の先頭にタイトル（<h1>）は入れない',
    '- サブキーワードは不自然にならない範囲で見出しや本文に入れる',
    '- 確かでない数字・固有名詞・体験談をでっち上げない',
    '- お手本記事は「構成・口調・文章のリズム」の参考にするだけで、内容や文章を写さない',
    `- 本文の長さはお手本記事に合わせず、必ず「${ARTICLE.BODY_LENGTH}」にする。足りない分は、読者に役立つ具体的な説明・手順・例を増やして補う（同じ内容のくり返しで水増ししない）`,
  ].join('\n');

  // user：今回のお題（お手本とキーワード）
  const user = [
    '<sample_article>',
    sampleArticle,
    '</sample_article>',
    '',
    `メインキーワード：${keyword}`,
    `サブキーワード：${subKeywords.length ? subKeywords.join('、') : 'なし'}`,
    '',
    '上のお手本記事の書き方を参考に、このキーワードで新しい記事を書いてください。',
  ].join('\n');

  return {
    model: CLAUDE.MODEL,
    max_tokens: CLAUDE.MAX_TOKENS,
    system: system,
    messages: [{ role: 'user', content: user }],
    output_config: {
      effort: CLAUDE.EFFORT,
      // 【structured outputs】返ってくる形を「この3項目のJSON」に固定します。
      // これで「形が崩れて読み取れない」失敗をほぼ防げます
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '記事タイトル' },
            meta_description: { type: 'string', description: 'メタディスクリプション' },
            body: { type: 'string', description: '記事本文（HTML）' },
          },
          required: ['title', 'meta_description', 'body'],
          additionalProperties: false,
        },
      },
    },
    // 【fallbacks】Claude が安全のための判断で回答を断ったとき、自動で別のモデルが代わりに答えます
    fallbacks: 'default',
  };
}

/**
 * Claude API に送信して、返ってきたデータを受け取ります。
 */
function callClaude_(apiKey, payload) {
  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': CLAUDE.API_VERSION,
      'anthropic-beta': 'server-side-fallback-2026-07-01', // fallbacks を使うための指定
    },
    payload: JSON.stringify(payload),
    // 【なぜ true にするか】エラーのときもGASが勝手に止まらず、理由を受け取れるようにするためです
    muteHttpExceptions: true,
  };

  let response;
  try {
    response = UrlFetchApp.fetch(CLAUDE.URL, options);
  } catch (e) {
    throw new Error(`Claude APIに接続できませんでした（通信エラーまたは時間切れ）。少し待ってもう一度試してください。詳細：${e.message}`);
  }

  const code = response.getResponseCode();
  const text = response.getContentText();
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`Claude APIから読めない返事が来ました（コード${code}）。`);
  }

  if (code !== 200) {
    throw new Error(explainApiError_(code, data));
  }

  // 料金の確認用に、使ったトークン数を「実行ログ」に残す
  if (data.usage) {
    Logger.log(`使用トークン：入力 ${data.usage.input_tokens} ／ 出力 ${data.usage.output_tokens}（モデル：${data.model}）`);
  }
  return data;
}

/**
 * エラーコードを、日本語の分かりやすい説明に直します。
 */
function explainApiError_(code, data) {
  const detail = (data && data.error && data.error.message) || '';
  if (code === 401) return 'APIキーが正しくありません。スクリプトプロパティのキーを確認してください（前後の空白やコピー漏れに注意）。';
  if (code === 403) return 'このAPIキーには使う権限がありません。Claude Consoleでキーの設定を確認してください。';
  if (code === 429) return '短時間に送りすぎたため、制限がかかりました。1分ほど待ってからもう一度試してください。';
  if (code === 400 && /credit/i.test(detail)) return 'APIのクレジット（残高）が足りません。Claude Consoleの「Billing」でクレジットを購入してください。';
  if (code === 400) return `送った内容に問題がありました（コード400）。詳細：${detail}`;
  if (code === 529 || code >= 500) return `Claude側が混み合っているか、一時的な不具合です（コード${code}）。少し待ってからもう一度試してください。`;
  return `Claude APIでエラーが起きました（コード${code}）。詳細：${detail}`;
}

/**
 * 返ってきたデータから、タイトル・メタディスクリプション・本文を取り出します。
 */
function parseArticle_(data) {
  // 【なぜ stop_reason を見るか】途中で止まった場合、記事が不完全なまま書き込まれるのを防ぐためです
  if (data.stop_reason === 'refusal') {
    throw new Error('Claudeがこのキーワードでの記事作成を断りました。キーワードを見直してください。');
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error('記事が長すぎて途中で切れました。Config.gs の MAX_TOKENS を増やすか、文字数の目安を減らしてください。');
  }

  // 返事の中から文章（type が text）の部分だけを集める
  const text = (data.content || [])
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('');

  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error('Claudeの返事をJSONとして読み取れませんでした。もう一度実行してください。');
  }

  return {
    title: json.title,
    meta: json.meta_description,
    body: json.body,
  };
}
