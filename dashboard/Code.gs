/**
 * Finance Tool review dashboard: the Apps Script side.
 *
 * Reads the Sheet's tabs by header name and hands the dashboard page one
 * object. Writes only Will's own review entries (marks, expense types,
 * outcomes, answers and notes), which the build brief allows outside the
 * kit's commit commands. It never adds or removes a row.
 */

var TAX_YEARS = ["2025-26", "2026-27"];
var OTHER_INCOME_TYPES = ["Salary", "PAYE tax deducted", "Dividends"];

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Finance Tool").addItem("Open review dashboard", "openDashboard").addToUi();
}

function openDashboard() {
  var page = HtmlService.createHtmlOutputFromFile("Dashboard").setWidth(1400).setHeight(900);
  SpreadsheetApp.getUi().showModelessDialog(page, "Finance Tool Review");
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile("Dashboard").setTitle("Finance Tool Review");
}

/* ---------------------------------------------------------------- reading */

/** A tab as { headers, rows }, each row an object keyed by header plus _row, its sheet row number. */
function readTab_(name) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error("The Sheet has no tab named " + name + ". Run init-sheet first.");
  var values = sheet.getDataRange().getValues();
  var headers = (values[0] || []).map(String);
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = { _row: r + 1 }, blank = true;
    for (var c = 0; c < headers.length; c++) {
      var v = values[r][c];
      row[headers[c]] = v;
      if (v !== "" && v !== false) blank = false;
    }
    if (!blank) rows.push(row);
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

function iso_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, SpreadsheetApp.getActive().getSpreadsheetTimeZone(), "yyyy-MM-dd");
  return String(value || "");
}

function num_(value) {
  return typeof value === "number" ? value : 0;
}

function getDashboardData() {
  var tx = readTab_("Transactions").rows;
  var suppliers = readTab_("Suppliers").rows.map(function (r) {
    return {
      row: r._row, name: String(r["Supplier"]), descriptors: String(r["Descriptors seen"]), charges: num_(r["Charges"]), total: num_(r["Total"]),
      accounts: String(r["Accounts"]), suggestedMark: String(r["Suggested mark"]), suggestedType: String(r["Suggested expense type"]), basis: String(r["Basis"]),
      mark: String(r["Mark"]), type: String(r["Expense type"]), investigation: String(r["Investigation result"]), note: String(r["Note"])
    };
  });

  // What the evidence says about each payment, for the line by line review.
  var evidence = {};
  readTab_("Evidence").rows.forEach(function (e) {
    var id = String(e["Transaction ID"]);
    if (id) evidence[id] = (evidence[id] ? evidence[id] + " | " : "") + String(e["Subject"] || e["File"]);
  });
  var mixed = {};
  suppliers.forEach(function (s) { if (s.mark === "Mixed") mixed[s.name] = true; });
  var charges = tx.filter(function (t) { return mixed[String(t["Supplier"])] && (t["Role"] === "payment" || t["Role"] === "refund"); }).map(function (t) {
    var scope = String(t["Scope"]);
    return {
      id: String(t["ID"]), supplier: String(t["Supplier"]), date: iso_(t["Date"]), description: String(t["Description"]), amount: num_(t["GBP amount"]),
      account: String(t["Account"]), detail: evidence[String(t["ID"])] || "", scope: scope === "business" || scope === "personal" ? scope : "", type: String(t["Expense type"])
    };
  });

  var allowability = readTab_("Allowability").rows.map(function (a) {
    return {
      row: a._row, id: String(a["ID"]), issue: String(a["Issue"]), rows: String(a["Rows affected"]), total: num_(a["Total"]), view: String(a["Claude's view"]),
      reasoning: String(a["Reasoning"]), ref: String(a["HMRC reference"]), outcome: String(a["Outcome"]),
      pct: a["Allowable %"] === "" ? "" : Math.round(num_(a["Allowable %"]) * 100), note: String(a["Will's note"])
    };
  });
  var questions = readTab_("Questions").rows.map(function (q) {
    return {
      row: q._row, id: String(q["ID"]), raised: iso_(q["Raised"]), topic: String(q["Topic"]), question: String(q["Question"]),
      options: String(q["Options"]).split("|").map(function (o) { return o.trim(); }).filter(String),
      answer: String(q["Will's answer"]), status: String(q["Status"]) || "open"
    };
  });
  var gaps = readTab_("Gaps").rows.map(function (g) {
    return { type: String(g["Type"]), date: iso_(g["Date"]), supplier: String(g["Supplier"]) || String(g["Reference"]), amount: g["Amount"], account: String(g["Account"]), detail: String(g["Detail"]) };
  });

  var coverageTab = readTab_("Coverage");
  var accounts = coverageTab.headers.slice(1);
  var years = {};
  TAX_YEARS.forEach(function (ty, t) { years[ty] = yearData_(ty, t, tx, coverageTab, accounts); });

  return {
    live: true, stages: stages_(tx, suppliers, charges, allowability, gaps), suppliers: suppliers, charges: charges,
    allowability: allowability, questions: questions, gaps: gaps, accounts: accounts, years: years
  };
}

/** One tax year's coverage and totals. Totals are read from the Summary tab, never recomputed here. */
function yearData_(taxYear, index, tx, coverageTab, accounts) {
  var start = Number(taxYear.slice(0, 4));
  var coverage = coverageTab.rows.filter(function (r) {
    var m = iso_(r["Month"]).slice(0, 7); // yyyy-mm
    return m >= start + "-04" && m <= (start + 1) + "-03";
  }).map(function (r) {
    return { month: iso_(r["Month"]).slice(0, 7), cells: accounts.map(function (a) { var v = String(r[a]).toLowerCase(); return v === "covered" ? "ok" : v === "missing" || v === "part" ? v : "none"; }) };
  });

  var summary = SpreadsheetApp.getActive().getSheetByName("Summary").getDataRange().getValues();
  var firstCol = 2 + index * 5; // Q1 column for this year, zero-based
  var figures = {}, income = [0, 0, 0, 0], other = [], capital = [];
  for (var r = 2; r < summary.length; r++) {
    var label = String(summary[r][0]);
    var quarters = [0, 1, 2, 3].map(function (q) { return num_(summary[r][firstCol + q]); });
    if (label === "Total expenses counted") break;
    if (label) figures[label] = quarters;
  }
  summary.forEach(function (row) {
    if (String(row[0]).indexOf("Self-employment income") === 0) income = [0, 1, 2, 3].map(function (q) { return num_(row[firstCol + q]); });
    if (OTHER_INCOME_TYPES.indexOf(String(row[0])) >= 0) other.push([String(row[0]), num_(row[2 + index])]);
  });

  var notCounted = 0;
  tx.forEach(function (t) {
    if (String(t["Tax year"]) !== taxYear) return;
    var counts = (t["Role"] === "payment" || t["Role"] === "refund") && t["Scope"] === "business";
    if (counts && t["Confirmed"] !== true) notCounted += num_(t["GBP amount"]);
    if (t["Allowability"] === "capital item") capital.push([iso_(t["Date"]), String(t["Supplier"]), String(t["Description"]), num_(t["GBP amount"])]);
  });
  return { coverage: coverage, figures: figures, income: income, notCounted: notCounted, other: other, capital: capital };
}

/** Where the run stands, worked out from what is on the Sheet. */
function stages_(tx, suppliers, charges, allowability, gaps) {
  var linked = tx.filter(function (t) { return t["Linked row"] !== ""; }).length;
  var marked = suppliers.filter(function (s) { return s.mark !== ""; }).length;
  var receipts = tx.filter(function (t) { return t["Receipt status"] === "found"; }).length;
  var decided = charges.filter(function (c) { return c.scope !== ""; }).length;
  var open = allowability.filter(function (a) { return a.outcome === ""; }).length;
  var confirmed = tx.filter(function (t) { return t["Confirmed"] === true; }).length;
  function stage(name, done, started, note) { return { name: name, state: done ? "done" : started ? "now" : "wait", note: note }; }
  return [
    stage("Statements parsed", tx.length > 0, false, tx.length + " payments on the Sheet"),
    stage("Linked and invoices matched", linked > 0, tx.length > 0, linked + " rows linked"),
    stage("Suppliers named", suppliers.length > 0, linked > 0, suppliers.length + " suppliers"),
    stage("First review", suppliers.length > 0 && marked === suppliers.length, suppliers.length > 0, marked + " of " + suppliers.length + " suppliers marked"),
    stage("Receipts fetched from email", receipts > 0, false, receipts + " payments with a receipt"),
    stage("Second review", charges.length > 0 && decided === charges.length, charges.length > 0, decided + " of " + charges.length + " mixed charges decided"),
    stage("Gaps report", gaps.length > 0, false, gaps.length + " gaps listed"),
    stage("Allowability check", allowability.length > 0 && open === 0, allowability.length > 0, open + " decisions open"),
    stage("Summary", confirmed > 0, false, confirmed + " payments confirmed")
  ];
}

/* ---------------------------------------------------------------- writing */

/** Writes named cells on one row, finding each column by its header. */
function writeCells_(tab, row, cells) {
  Object.keys(cells).forEach(function (header) {
    var col = tab.headers.indexOf(header);
    if (col < 0) throw new Error("Tab " + tab.sheet.getName() + " has no column " + header);
    tab.sheet.getRange(row, col + 1).setValue(cells[header]);
  });
}

/** The row must still hold the item the page was showing, in case the tab was sorted meanwhile. */
function checkRow_(tab, row, header, expected) {
  var col = tab.headers.indexOf(header);
  var found = String(tab.sheet.getRange(row, col + 1).getValue());
  if (found !== String(expected)) throw new Error("Row " + row + " now holds " + found + ", not " + expected + ". Reload the dashboard and try again.");
}

function saveSupplier(p) {
  var tab = readTab_("Suppliers");
  checkRow_(tab, p.row, "Supplier", p.name);
  writeCells_(tab, p.row, { "Mark": p.mark, "Expense type": p.type, "Note": p.note });
}

function saveCharge(p) {
  var tab = readTab_("Transactions");
  var match = tab.rows.filter(function (r) { return String(r["ID"]) === String(p.id); });
  if (match.length !== 1) throw new Error("Expected one Transactions row with ID " + p.id + ", found " + match.length);
  writeCells_(tab, match[0]._row, { "Scope": p.scope, "Expense type": p.type, "Decided by": p.scope ? "Will" : "" });
}

function saveAllowability(p) {
  var tab = readTab_("Allowability");
  checkRow_(tab, p.row, "ID", p.id);
  var pct = p.outcome === "part allowable" && p.pct !== "" ? Number(p.pct) / 100 : "";
  writeCells_(tab, p.row, { "Outcome": p.outcome, "Allowable %": pct, "Will's note": p.note });
}

function saveQuestion(p) {
  var tab = readTab_("Questions");
  checkRow_(tab, p.row, "ID", p.id);
  writeCells_(tab, p.row, { "Will's answer": p.answer, "Status": p.status });
}
