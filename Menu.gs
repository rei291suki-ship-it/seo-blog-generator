/**
 * Menu.gs
 * 「記事生成」メニューと、メニューから呼ばれる処理
 */

/**
 * スプレッドシートを開いたときに自動で動く関数。
 * 【仕組み】onOpen という名前にすると、GASが開くたびに自動で実行してくれます。
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('記事生成')
    .addItem('選択した行の記事を生成', 'generateSelectedRows')
    .addItem('選択した行の内容を確認（テスト用）', 'checkSelectedRows')
    .addSeparator()
    .addItem('WordPress送信内容を確認（テストモード）', 'previewWordPressDrafts')
    .addItem('WordPressに下書き保存', 'saveWordPressDrafts')
    .addSeparator()
    .addItem('シートを初期設定する', 'setupSheet')
    .addToUi();
}

/**
 * メニュー「選択した行の記事を生成」
 */
function generateSelectedRows() {
  const ui = SpreadsheetApp.getUi();

  let rows;
  let sampleArticle;
  try {
    rows = getSelectedRowsData_();
    sampleArticle = getSampleArticle_(); // お手本記事は最初に1回だけ読む
  } catch (e) {
    ui.alert(e.message);
    return;
  }
  if (rows.length === 0) {
    ui.alert('キーワードが入った行（2行目以降）を選択してから実行してください。');
    return;
  }
  if (rows.length > MAX_ROWS_PER_RUN) {
    ui.alert(`一度に生成できるのは${MAX_ROWS_PER_RUN}行までです（今は${rows.length}行選ばれています）。\n` +
      'GASは1回の実行が6分を超えると止まってしまうため、分けて実行してください。');
    return;
  }

  // 生成済みの行を誤って上書きしないよう確認する
  const doneCount = rows.filter(r => r.status === STATUS.DONE || r.status === STATUS.DRAFTED).length;
  if (doneCount > 0) {
    const answer = ui.alert(
      `${doneCount}行はすでに生成済みです。上書きしますか？`,
      ui.ButtonSet.YES_NO
    );
    if (answer !== ui.Button.YES) return;
  }

  let success = 0;
  let failed = 0;

  rows.forEach(item => {
    if (!item.keyword) {
      updateStatus_(item.row, STATUS.ERROR, 'キーワード（A列）が空です');
      failed++;
      return;
    }

    // 【なぜ try/catch で囲むか】1行で失敗しても、残りの行を止めずに進めるためです
    try {
      updateStatus_(item.row, STATUS.PROCESSING);
      const article = createArticle_(item.keyword, item.subKeywords, sampleArticle);
      writeArticle_(item.row, article);
      updateStatus_(item.row, STATUS.DONE);
      success++;
    } catch (e) {
      updateStatus_(item.row, STATUS.ERROR, e.message);
      failed++;
    }
  });

  ui.alert(`処理が終わりました。\n成功：${success}件　失敗：${failed}件`);
}

/**
 * メニュー「選択した行の内容を確認（テスト用）」
 * シートは書き換えず、読み取れた内容を表示するだけです。
 */
function checkSelectedRows() {
  const ui = SpreadsheetApp.getUi();
  try {
    const rows = getSelectedRowsData_();
    if (rows.length === 0) {
      ui.alert('2行目以降の行を選択してください。');
      return;
    }
    const lines = rows.map(r =>
      `${r.row}行目：${r.keyword || '（空）'} ／ サブ：${r.subKeywords.join('、') || 'なし'} ／ 状態：${r.status || '（空）'}`
    );
    ui.alert('選択中の行', lines.join('\n'), ui.ButtonSet.OK);
  } catch (e) {
    ui.alert(e.message);
  }
}

// ============================================================
// STEP 3：WordPress 連携
// ============================================================

/**
 * メニュー「WordPress送信内容を確認（テストモード）」
 * WordPressには送らず、送る予定の内容を「送信ログ」シートに書くだけです。
 */
function previewWordPressDrafts() {
  runWordPress_(true);
}

/**
 * メニュー「WordPressに下書き保存」
 * 実際に WordPress へ「下書き」として送ります（公開はしません）。
 */
function saveWordPressDrafts() {
  runWordPress_(false);
}

/**
 * WordPress 送信の共通処理
 * @param {boolean} isTest true＝テストモード（送らない）／false＝本番（下書きとして送る）
 */
function runWordPress_(isTest) {
  const ui = SpreadsheetApp.getUi();
  const mode = isTest ? 'テスト' : '本番';

  let articles;
  let settings;
  try {
    articles = getSelectedArticles_();
    // テストモードでは設定がなくても動くようにする（URL欄に「未設定」と書く）
    settings = getWpSettings_(!isTest);
  } catch (e) {
    ui.alert(e.message);
    return;
  }
  if (articles.length === 0) {
    ui.alert('送りたい記事の行（2行目以降）を選択してから実行してください。');
    return;
  }

  // 送れる行と、飛ばす行に分ける
  const targets = [];
  const skipped = [];
  articles.forEach(a => {
    if (a.postId || a.status === STATUS.DRAFTED) {
      // 送り直すと同じ下書きが2つできてしまうため、送信済みの行は飛ばす
      skipped.push(`${a.row}行目：送信済みのため飛ばしました`);
    } else if (!a.title || !a.body || a.status === STATUS.PROCESSING) {
      skipped.push(`${a.row}行目：記事がまだないため飛ばしました（先に記事を生成してください）`);
    } else {
      targets.push(a);
    }
  });

  if (targets.length === 0) {
    ui.alert('送れる行がありませんでした。\n\n' + skipped.join('\n'));
    return;
  }

  // 本番のときは、押し間違い防止のためにもう一度確認する
  if (!isTest) {
    const answer = ui.alert(
      `${targets.length}件をWordPressに「下書き」として保存します。\n（公開はされません）よろしいですか？`,
      ui.ButtonSet.YES_NO
    );
    if (answer !== ui.Button.YES) return;
  }

  const url = settings.siteUrl ? getPostsEndpoint_(settings.siteUrl) : `（${WP_PROPS.SITE_URL} 未設定）`;
  let success = 0;
  let failed = 0;

  targets.forEach(a => {
    const payload = buildPostPayload_(a);
    logPayload_(mode, a, url, payload); // 実行ログ（Logger.log）にも送信内容を出す

    if (isTest) {
      // テストモード：送らずにログだけ書く。シートのステータスも変えない
      appendSendLog_(mode, a, url, payload, 'テストモードのため送信していません');
      success++;
      return;
    }

    try {
      const result = sendDraftToWordPress_(settings, payload);
      // 【なぜ先に書くか】下書き以外で保存されていた場合でも、投稿IDを残して
      // 送り直し（二重投稿）を防ぎ、どの記事か後から確認できるようにするためです
      writeWordPressResult_(a.row, result.id, result.editUrl);

      // 【安全策3】保存された記事の状態が、本当に下書きか確かめます
      if (result.status !== 'draft') {
        const warning = `【要確認】記事が下書き以外の状態（${result.status}）で保存されました。すぐにWordPressの管理画面で確認してください：${result.editUrl}`;
        updateStatus_(a.row, STATUS.ERROR, warning);
        appendSendLog_(mode, a, url, payload, warning);
        failed++;
        return;
      }

      updateStatus_(a.row, STATUS.DRAFTED);
      appendSendLog_(mode, a, url, payload, `成功：投稿ID ${result.id}（下書き）`);
      success++;
    } catch (e) {
      updateStatus_(a.row, STATUS.ERROR, `WordPress送信エラー：${e.message}`);
      appendSendLog_(mode, a, url, payload, `エラー：${e.message}`);
      failed++;
    }
  });

  let message = isTest
    ? `テストモードで ${success}件 の送信内容を「${LOG_SHEET_NAME}」シートに書きました。\n（WordPressには送っていません）`
    : `WordPressへの下書き保存が終わりました。\n成功：${success}件　失敗：${failed}件`;
  if (skipped.length) message += '\n\n' + skipped.join('\n');
  ui.alert(message);
}
