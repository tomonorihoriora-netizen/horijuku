/**
 * WordPress 自動入稿スクリプト
 *
 * 機能:
 *  - スプレッドシートからデータを読み取り、Googleドキュメントの本文を取得して
 *    WordPress REST API 経由で「下書き」として一括投稿する
 *
 * 前提:
 *  - WordPress にアプリケーションパスワードが設定済みであること
 *  - スプレッドシートの列構成:
 *      A列: No
 *      E列: タイトル案（WPのタイトル）
 *      F列: ステータス
 *      J列: 記事URL（GoogleドキュメントのURL）
 *      K列: パーマリンク（WPのスラッグ）
 *      N列: WP入稿ステータス（実行結果書き込み用）
 *      O列: WP編集URL（実行結果書き込み用）
 */

// ============================================================
//  定数定義（実際の値に置き換えてください）
// ============================================================

/** WordPress サイトの URL（末尾スラッシュなし） */
var WP_SITE_URL = 'https://your-wordpress-site.com';

/** WordPress のユーザー名 */
var WP_USERNAME = 'your_username';

/**
 * WordPress のアプリケーションパスワード
 * （WordPress 管理画面 > ユーザー > プロフィール > アプリケーションパスワード で生成）
 * 例: 'AbCd EfGh IjKl MnOp QrSt UvWx'（スペース区切りのまま貼り付け可）
 */
var WP_APP_PASSWORD = 'xxxx xxxx xxxx xxxx xxxx xxxx';

/** 処理対象とするF列のステータス値 */
var TARGET_STATUS = '作成済';

// ============================================================
//  列インデックス定義（1始まり）
// ============================================================
var COL_NO           = 1;   // A列
var COL_TITLE        = 5;   // E列
var COL_STATUS       = 6;   // F列
var COL_DOC_URL      = 10;  // J列
var COL_SLUG         = 11;  // K列
var COL_WP_STATUS    = 14;  // N列
var COL_WP_EDIT_URL  = 15;  // O列

// ============================================================
//  メニュー追加（onOpen）
// ============================================================

/**
 * スプレッドシートを開いたときに「WP入稿」メニューを追加する。
 * ※ 既存の onOpen がある場合は、この関数の中身を既存の onOpen 末尾に追記してください。
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('WP入稿')
    .addItem('下書き一括投稿を実行', 'postToWordPress')
    .addSeparator()
    .addItem('設定を確認（接続テスト）', 'testWordPressConnection')
    .addToUi();
}

// ============================================================
//  メイン処理
// ============================================================

/**
 * スプレッドシートのデータを読み取り、条件を満たす行を WordPress に下書き投稿する。
 */
function postToWordPress() {
  var ss     = SpreadsheetApp.getActiveSpreadsheet();
  var sheet  = ss.getActiveSheet();
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    SpreadsheetApp.getUi().alert('投稿対象のデータが見つかりませんでした。');
    return;
  }

  // 2行目以降の全データを一括取得
  var dataRange = sheet.getRange(2, 1, lastRow - 1, COL_WP_EDIT_URL);
  var data      = dataRange.getValues();

  var successCount = 0;
  var errorCount   = 0;
  var skipCount    = 0;

  for (var i = 0; i < data.length; i++) {
    var row        = data[i];
    var rowIndex   = i + 2; // スプレッドシート上の行番号（1始まり）

    var status     = String(row[COL_STATUS - 1]).trim();
    var wpStatus   = String(row[COL_WP_STATUS - 1]).trim();

    // 処理対象外の行をスキップ
    if (status !== TARGET_STATUS || wpStatus !== '') {
      skipCount++;
      continue;
    }

    var title   = String(row[COL_TITLE - 1]).trim();
    var docUrl  = String(row[COL_DOC_URL - 1]).trim();
    var slug    = String(row[COL_SLUG - 1]).trim();

    Logger.log('処理中: 行 %s / タイトル: %s', rowIndex, title);

    // --- 1. Google ドキュメント ID の抽出 ---
    var docId = extractGoogleDocId(docUrl);
    if (!docId) {
      writeResult(sheet, rowIndex, 'エラー: ドキュメントIDを抽出できません。URLを確認してください。', '');
      errorCount++;
      continue;
    }

    // --- 2. Google ドキュメントの本文を HTML として取得 ---
    var htmlContent;
    try {
      htmlContent = getDocumentHtml(docId);
    } catch (e) {
      writeResult(sheet, rowIndex, 'エラー: ドキュメント取得失敗 - ' + e.message, '');
      errorCount++;
      continue;
    }

    // --- 3. WordPress REST API に投稿 ---
    try {
      var result = postDraftToWordPress(title, htmlContent, slug);
      var editUrl = WP_SITE_URL + '/wp-admin/post.php?post=' + result.id + '&action=edit';
      writeResult(sheet, rowIndex, '投稿済', editUrl);
      successCount++;
      Logger.log('投稿成功: 記事ID=%s / 編集URL=%s', result.id, editUrl);
    } catch (e) {
      writeResult(sheet, rowIndex, 'エラー: WP投稿失敗 - ' + e.message, '');
      errorCount++;
      Logger.log('投稿エラー: 行 %s / %s', rowIndex, e.message);
    }

    // API レート制限を避けるため少し待機
    Utilities.sleep(500);
  }

  // 完了メッセージ
  var msg = '処理完了\n\n'
          + '✅ 投稿成功: ' + successCount + ' 件\n'
          + '❌ エラー: '   + errorCount   + ' 件\n'
          + '⏭ スキップ: ' + skipCount    + ' 件';
  SpreadsheetApp.getUi().alert(msg);
}

// ============================================================
//  補助関数
// ============================================================

/**
 * Google ドキュメントの URL からドキュメント ID を抽出する。
 *
 * 対応フォーマット:
 *   https://docs.google.com/document/d/{ID}/edit
 *   https://docs.google.com/document/d/{ID}/
 *
 * @param {string} url Google ドキュメントの URL
 * @returns {string|null} ドキュメント ID、抽出失敗時は null
 */
function extractGoogleDocId(url) {
  if (!url) return null;
  var match = url.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * Google ドキュメントの本文を HTML 形式で取得する。
 *
 * Google Docs API（Drive エクスポート）を使って HTML をエクスポートし、
 * 不要なスタイル・メタ情報を除去して本文部分だけを返す。
 *
 * @param {string} docId Google ドキュメントの ID
 * @returns {string} HTML 文字列
 */
function getDocumentHtml(docId) {
  // Drive API でドキュメントを HTML としてエクスポート
  var exportUrl = 'https://docs.google.com/document/d/' + docId + '/export?format=html';
  var response  = UrlFetchApp.fetch(exportUrl, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });

  if (response.getResponseCode() !== 200) {
    throw new Error('ドキュメントの取得に失敗しました (HTTP ' + response.getResponseCode() + ')');
  }

  var fullHtml = response.getContentText();

  // <body>〜</body> の内容だけを取り出す
  var bodyMatch = fullHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) {
    throw new Error('<body> タグが見つかりませんでした。');
  }

  var bodyHtml = bodyMatch[1];

  // Google Docs 固有のインラインスタイルをある程度クリーンアップ
  bodyHtml = cleanupGoogleDocsHtml(bodyHtml);

  return bodyHtml;
}

/**
 * Google Docs がエクスポートした HTML から不要な属性・タグを除去し、
 * WordPress に貼り付けやすい形に整形する。
 *
 * @param {string} html 生の HTML 文字列
 * @returns {string} クリーンアップ後の HTML 文字列
 */
function cleanupGoogleDocsHtml(html) {
  // インラインスタイルを除去
  html = html.replace(/ style="[^"]*"/gi, '');

  // class 属性を除去
  html = html.replace(/ class="[^"]*"/gi, '');

  // id 属性を除去
  html = html.replace(/ id="[^"]*"/gi, '');

  // <span> タグを除去（内容は保持）
  html = html.replace(/<span[^>]*>/gi, '');
  html = html.replace(/<\/span>/gi, '');

  // 連続する空白・改行を整理
  html = html.replace(/\n{3,}/g, '\n\n');
  html = html.replace(/[ \t]{2,}/g, ' ');

  // 空の <p> タグを除去
  html = html.replace(/<p>\s*<\/p>/gi, '');

  return html.trim();
}

/**
 * WordPress REST API を使って記事を下書きとして投稿する。
 *
 * @param {string} title   記事タイトル
 * @param {string} content 記事本文（HTML）
 * @param {string} slug    パーマリンク用スラッグ
 * @returns {Object} WordPress API のレスポンスオブジェクト（id, link などを含む）
 */
function postDraftToWordPress(title, content, slug) {
  var apiUrl = WP_SITE_URL + '/wp-json/wp/v2/posts';

  // Basic 認証（アプリケーションパスワード）
  var credentials = Utilities.base64Encode(WP_USERNAME + ':' + WP_APP_PASSWORD);

  var payload = {
    title:   title,
    content: content,
    status:  'draft',
    slug:    slug || undefined
  };

  // slug が空の場合はキーを削除
  if (!slug) delete payload.slug;

  var options = {
    method:             'post',
    contentType:        'application/json',
    headers: {
      Authorization: 'Basic ' + credentials
    },
    payload:            JSON.stringify(payload),
    muteHttpExceptions: true
  };

  var response     = UrlFetchApp.fetch(apiUrl, options);
  var responseCode = response.getResponseCode();
  var responseText = response.getContentText();

  if (responseCode !== 201) {
    var errMsg;
    try {
      var errJson = JSON.parse(responseText);
      errMsg = errJson.message || responseText;
    } catch (e) {
      errMsg = responseText;
    }
    throw new Error('HTTP ' + responseCode + ': ' + errMsg);
  }

  return JSON.parse(responseText);
}

/**
 * スプレッドシートの指定行の N 列・O 列に結果を書き込む。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} rowIndex スプレッドシート上の行番号（1始まり）
 * @param {string} wpStatus N列に書き込む値
 * @param {string} editUrl  O列に書き込む値
 */
function writeResult(sheet, rowIndex, wpStatus, editUrl) {
  sheet.getRange(rowIndex, COL_WP_STATUS).setValue(wpStatus);
  sheet.getRange(rowIndex, COL_WP_EDIT_URL).setValue(editUrl);
  SpreadsheetApp.flush(); // 即時反映
}

// ============================================================
//  接続テスト
// ============================================================

/**
 * WordPress への接続テストを行う。
 * 「WP入稿」メニューの「設定を確認（接続テスト）」から実行する。
 */
function testWordPressConnection() {
  var apiUrl     = WP_SITE_URL + '/wp-json/wp/v2/users/me';
  var credentials = Utilities.base64Encode(WP_USERNAME + ':' + WP_APP_PASSWORD);

  try {
    var response = UrlFetchApp.fetch(apiUrl, {
      method:  'get',
      headers: { Authorization: 'Basic ' + credentials },
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    if (code === 200) {
      var user = JSON.parse(response.getContentText());
      SpreadsheetApp.getUi().alert(
        '✅ 接続成功！\n\n'
        + 'サイト: ' + WP_SITE_URL + '\n'
        + 'ユーザー: ' + user.name + ' (ID: ' + user.id + ')'
      );
    } else {
      SpreadsheetApp.getUi().alert(
        '❌ 接続失敗\n\nHTTP ' + code + '\n' + response.getContentText()
      );
    }
  } catch (e) {
    SpreadsheetApp.getUi().alert('❌ エラー\n\n' + e.message);
  }
}
