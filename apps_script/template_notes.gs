/**
 * 願浮沉2:無火戰爭 —— 試算表裡的人員附註
 *
 * 綁在範本試算表上(「擴充功能」->「Apps Script」):在各分頁填入人員姓名時,自動把性別與意外狀況
 * 寫成儲存格附註。正式版的範本與 demo 的範本貼同一份。
 *
 * 綁定的腳本會跟著範本一起被複製到每份場次檔,拿到場次檔的編輯者看得到、也改得了裡面的程式碼,
 * 所以這裡只放附註功能。建立場次檔案的程式與密語在獨立的專案裡,見 session_files.gs。
 */
function onEdit(e) {
  var sheet = e.source.getActiveSheet();
  var sheetName = sheet.getName();
  
  // 排除不需要附註功能的分頁
  var excludedSheets = ['Staff_Book', 'Business_Skills', 'Fight_Skills', 'Global_Param'];
  if (excludedSheets.indexOf(sheetName) !== -1) return;
  
  var range = e.range;
  var excludedCols = ['A']; // A欄是角色欄，不做附註
  
  var values = range.getValues();
  var staffBook = e.source.getSheetByName('Staff_Book');
  var names = staffBook.getRange('B3:B63').getValues();
  
  for (var r = 0; r < values.length; r++) {
    for (var c = 0; c < values[r].length; c++) {
      var cell = range.getCell(r + 1, c + 1);
      var colLetter = cell.getA1Notation().replace(/[0-9]/g, '');
      
      if (excludedCols.indexOf(colLetter) !== -1) continue;
      
      var value = values[r][c];
      
      if (!value) {
        cell.clearNote();
        continue;
      }
      
      var found = false;
      for (var i = 0; i < names.length; i++) {
        if (names[i][0] === value) {
          var rowIndex = i + 3;
          var gender = staffBook.getRange('C' + rowIndex).getValue();
          var incident = staffBook.getRange('E' + rowIndex).getValue();
          var note = '性別：' + gender + (incident ? '\n意外狀況：' + incident : '');
          cell.setNote(note);
          found = true;
          break;
        }
      }
      if (!found) cell.clearNote();
    }
  }
}
