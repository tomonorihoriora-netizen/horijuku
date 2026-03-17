# WordPress 自動入稿 GAS スクリプト

## ファイル

| ファイル | 説明 |
|---|---|
| `wordpress_auto_post.gs` | WordPress 自動入稿用 Google Apps Script |

---

## GAS エディタへの貼り付け手順

### 1. GAS エディタを開く

スプレッドシートのメニューから **「拡張機能」→「Apps Script」** をクリックします。

### 2. 新しいファイルを追加する

既存スクリプトとの競合を避けるため、**新規ファイルを追加**します。

1. GAS エディタ左側の「ファイル」横の **「＋」ボタン** をクリック
2. 「スクリプト」を選択
3. ファイル名を `wordpress_auto_post` などに設定（`.gs` は自動付与）

### 3. コードを貼り付ける

`wordpress_auto_post.gs` の内容をすべてコピーして、新しいファイルに貼り付けます。

### 4. 定数を設定する

ファイル上部の定数を実際の値に書き換えます。

```javascript
var WP_SITE_URL    = 'https://your-wordpress-site.com'; // ← 自分のサイトURL
var WP_USERNAME    = 'your_username';                   // ← WPユーザー名
var WP_APP_PASSWORD = 'xxxx xxxx xxxx xxxx xxxx xxxx'; // ← アプリケーションパスワード
```

### 5. onOpen を既存コードに統合する（重要）

既存のスクリプトに `onOpen` 関数がある場合、**2つの `onOpen` は共存できません**。
既存の `onOpen` の末尾に以下を追記し、`wordpress_auto_post.gs` の `onOpen` 関数は削除してください。

```javascript
function onOpen() {
  // ↓ 既存コードはそのまま残す ↓

  // ↓↓ この部分を既存 onOpen の末尾に追記 ↓↓
  SpreadsheetApp.getUi()
    .createMenu('WP入稿')
    .addItem('下書き一括投稿を実行', 'postToWordPress')
    .addSeparator()
    .addItem('設定を確認（接続テスト）', 'testWordPressConnection')
    .addToUi();
}
```

### 6. 保存して再読み込み

`Ctrl + S`（Mac: `Cmd + S`）で保存後、スプレッドシートをリロードすると上部メニューに **「WP入稿」** が追加されます。

---

## WordPress アプリケーションパスワードの取得手順

1. WordPress 管理画面にログイン
2. **「ユーザー」→「プロフィール」** を開く
3. ページ下部の **「アプリケーションパスワード」** セクションを探す
4. 「新しいアプリケーションパスワード名」に任意の名前（例: `GAS連携`）を入力
5. 「新しいアプリケーションパスワードを追加」ボタンをクリック
6. 表示されたパスワード（スペース区切り 24文字）をコピーして `WP_APP_PASSWORD` に貼り付ける

> ⚠️ パスワードはこの画面でしか表示されません。必ずコピーしてください。

---

## 必要な API 権限（OAuth スコープ）の設定

GAS がアクセス権を要求する権限は以下の通りです。初回実行時に Google アカウントの認証画面が表示されます。

| 権限 | 用途 |
|---|---|
| Google スプレッドシートの読み取り・編集 | データ読み取りと結果書き込み |
| 外部サービスへの接続（UrlFetchApp） | Google Docs エクスポート・WordPress API 呼び出し |
| 現在のユーザーとして実行 | Google Docs の OAuth トークン取得 |

### appsscript.json の設定（必要な場合）

GAS エディタの「プロジェクトの設定」→「`appsscript.json` ファイルをエディタで表示する」を有効にし、以下のスコープが含まれていることを確認します。

```json
{
  "timeZone": "Asia/Tokyo",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/script.external_request"
  ]
}
```

---

## 使い方

1. スプレッドシートの **F列（ステータス）に「作成済」** と入力し、**N列（WP入稿ステータス）を空欄** にした行を用意する
2. **J列（記事URL）** に Google ドキュメントの URL を入力する
3. スプレッドシート上部メニュー **「WP入稿」→「下書き一括投稿を実行」** をクリック
4. 初回は Google アカウントの認証を求められるので許可する
5. 処理が完了すると結果ダイアログが表示され、各行の N列・O列 に結果が書き込まれる

---

## 処理フロー

```
スプレッドシート読み取り
  └─ F列="作成済" かつ N列が空欄 の行を抽出
       └─ J列のURLからGoogleドキュメントIDを抽出
            └─ Drive APIでHTMLエクスポート
                 └─ HTMLをクリーンアップ
                      └─ WordPress REST APIに下書き投稿 (POST /wp-json/wp/v2/posts)
                           ├─ 成功: N列="投稿済", O列=WP編集URL
                           └─ 失敗: N列="エラー: {内容}" → 次の行へ続行
```

---

## トラブルシューティング

| エラーメッセージ | 原因と対処法 |
|---|---|
| `HTTP 401` | ユーザー名またはアプリケーションパスワードが間違っています |
| `HTTP 403` | ユーザーに投稿権限がありません。管理者または編集者権限が必要です |
| `HTTP 404` | `WP_SITE_URL` が間違っているか、REST API が無効化されています |
| `ドキュメントIDを抽出できません` | J列のURLが Google ドキュメント形式でありません |
| `ドキュメント取得失敗` | ドキュメントの共有設定を確認してください（「リンクを知っている全員が閲覧可」推奨） |
