/**
 * SheetService.gs
 * スプレッドシートの読み書きを担当する場所
 */

/**
 * 「記事管理」シートを作り、見出し・列幅・プルダウンを設定します。
 * 最初に1回だけ実行すればOKです（何度実行しても壊れません）。
 */
function setupSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }

  // 見出し行：太字＋背景色で見やすく
  sheet.getRange(HEADER_ROW, 1, 1, HEADERS.length)
    .setValues([HEADERS])
    .setFontWeight('bold')
    .setBackground('#d9ead3');

  // 【なぜ固定するか】下にスクロールしても見出しが見えたままになります
  sheet.setFrozenRows(HEADER_ROW);

  sheet.setColumnWidth(COL.KEYWORD, 180);
  sheet.setColumnWidth(COL.SUB_KEYWORD, 220);
  sheet.setColumnWidth(COL.STATUS, 110);
  sheet.setColumnWidth(COL.TITLE, 250);
  sheet.setColumnWidth(COL.META, 250);
  sheet.setColumnWidth(COL.BODY, 400);
  sheet.setColumnWidth(COL.ERROR, 250);

  // 【なぜプルダウンにするか】手入力だと「完了」「生成完了」など書き方がブレて、
  // プログラムが正しく判定できなくなるのを防ぎます
  const rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(Object.values(STATUS), true)
    .build();
  sheet.getRange(HEADER_ROW + 1, COL.STATUS, sheet.getMaxRows() - HEADER_ROW, 1)
    .setDataValidation(rule);

  // 「サンプル記事」シートも作る（すでにあれば何もしない）
  if (!ss.getSheetByName(SAMPLE_SHEET_NAME)) {
    const sampleSheet = ss.insertSheet(SAMPLE_SHEET_NAME);
    sampleSheet.getRange('A1').setValue('サンプル記事（A2セルにお手本記事の本文を貼り付けてください）')
      .setFontWeight('bold');
    sampleSheet.setColumnWidth(1, 600);
  }

  // 「送信ログ」シートも作る（すでにあれば何もしない）
  if (!ss.getSheetByName(LOG_SHEET_NAME)) {
    const logSheet = ss.insertSheet(LOG_SHEET_NAME);
    logSheet.getRange(1, 1, 1, LOG_HEADERS.length)
      .setValues([LOG_HEADERS])
      .setFontWeight('bold')
      .setBackground('#cfe2f3');
    logSheet.setFrozenRows(1);
    logSheet.setColumnWidth(5, 500); // 「送った内容」は広めに
    logSheet.setColumnWidth(6, 300);
  }

  SpreadsheetApp.getUi().alert('初期設定が完了しました。A列にキーワードを入力してください。');
}

/**
 * 「サンプル記事」シートの A2 からお手本記事を読み取ります。
 * @return {string} お手本記事の本文
 */
function getSampleArticle_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SAMPLE_SHEET_NAME);
  if (!sheet) {
    throw new Error(`「${SAMPLE_SHEET_NAME}」シートがありません。「記事生成 → シートを初期設定する」を実行してください。`);
  }
  const text = String(sheet.getRange('A2').getValue()).trim();
  if (!text) {
    throw new Error(`「${SAMPLE_SHEET_NAME}」シートの A2 セルにお手本記事を貼り付けてください。`);
  }
  return text;
}

/**
 * 選択されている行のキーワード情報をまとめて取得します。
 * Ctrl（Macは⌘）で離れた行を複数選んだ場合にも対応しています。
 * @return {Array<{row:number, keyword:string, subKeywords:string[], status:string}>}
 */
function getSelectedRowsData_() {
  const sheet = SpreadsheetApp.getActiveSheet();
  return getSelectedRowNumbers_().map(row => {
    const values = sheet.getRange(row, 1, 1, COL.STATUS).getValues()[0];
    return {
      row: row,
      keyword: String(values[COL.KEYWORD - 1]).trim(),
      // 「安い, 初心者、おすすめ」→ ['安い','初心者','おすすめ']
      // 半角・全角のカンマと読点「、」のどれで区切ってもOKにしています
      subKeywords: String(values[COL.SUB_KEYWORD - 1])
        .split(/[,、，]/)
        .map(s => s.trim())
        .filter(s => s !== ''),
      status: String(values[COL.STATUS - 1]).trim(),
    };
  });
}

/**
 * 選択されている行の行番号を、小さい順に返します（見出し行は除く）。
 * 「記事管理」シート以外で実行したときはエラーにします。
 * 【なぜ分けたか】記事生成とWordPress送信の両方で使うため、共通の部品にしました
 * @return {number[]}
 */
function getSelectedRowNumbers_() {
  const sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== SHEET_NAME) {
    throw new Error(`「${SHEET_NAME}」シートを開いた状態で実行してください。`);
  }

  // 【なぜ Set を使うか】同じ行が2回選ばれていても、1回分にまとめるためです
  const rowNumbers = new Set();
  sheet.getActiveRangeList().getRanges().forEach(range => {
    for (let r = range.getRow(); r <= range.getLastRow(); r++) {
      if (r > HEADER_ROW) rowNumbers.add(r); // 見出し行は除外
    }
  });
  return [...rowNumbers].sort((a, b) => a - b);
}

/**
 * 選択されている行の記事データ（WordPressに送る分）を取得します。
 * @return {Array<{row:number, keyword:string, status:string, title:string, meta:string, body:string, postId:string}>}
 */
function getSelectedArticles_() {
  const sheet = SpreadsheetApp.getActiveSheet();
  return getSelectedRowNumbers_().map(row => {
    const v = sheet.getRange(row, 1, 1, COL.WP_URL).getValues()[0];
    return {
      row: row,
      keyword: String(v[COL.KEYWORD - 1]).trim(),
      status: String(v[COL.STATUS - 1]).trim(),
      title: String(v[COL.TITLE - 1]).trim(),
      meta: String(v[COL.META - 1]).trim(),
      body: String(v[COL.BODY - 1]).trim(),
      postId: String(v[COL.WP_POST_ID - 1]).trim(),
    };
  });
}

/**
 * WordPress に送った結果（投稿ID・編集URL）を I・J列に書き込みます。
 */
function writeWordPressResult_(row, postId, editUrl) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  sheet.getRange(row, COL.WP_POST_ID, 1, 2).setValues([[postId, editUrl]]);
}

/**
 * 指定した行のステータスと更新日時を書き込みます。
 * @param {number} row 行番号
 * @param {string} status STATUS のどれか
 * @param {string} [errorMessage] エラーのときの理由（省略すると空欄にする）
 */
function updateStatus_(row, status, errorMessage) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  sheet.getRange(row, COL.STATUS).setValue(status);
  sheet.getRange(row, COL.UPDATED_AT).setValue(new Date());
  sheet.getRange(row, COL.ERROR).setValue(errorMessage || '');

  // 【なぜ flush するか】GASは書き込みをまとめて後で反映するため、
  // これがないと「生成中」が画面に出ないまま処理が進んでしまいます
  SpreadsheetApp.flush();
}

/**
 * 生成した記事（タイトル・メタディスクリプション・本文）を D〜F列に書き込みます。
 */
function writeArticle_(row, article) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  sheet.getRange(row, COL.TITLE, 1, 3).setValues([[article.title, article.meta, article.body]]);
}
