const AMP = String.fromCharCode(38) + "amp;";
const LT = String.fromCharCode(38) + "lt;";
const GT = String.fromCharCode(38) + "gt;";
const QUOT = String.fromCharCode(38) + "quot;";

function xml(value: string): string {
  return value
    .replaceAll("&", AMP)
    .replaceAll("<", LT)
    .replaceAll(">", GT)
    .replaceAll('"', QUOT);
}

function csvCell(value: string): string {
  const risky = value.startsWith("=") || value.startsWith("+") || value.startsWith("-") || value.startsWith("@");
  const safe = risky ? `'${value}` : value;
  if (safe.includes(";") || safe.includes('"') || safe.includes("\n")) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function buildCsv(header: string[], rows: string[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(";"));
  return `\uFEFF${lines.join("\n")}\n`;
}

export function buildXls(sheetName: string, header: string[], rows: string[][]): string {
  const cell = (value: string) =>
    `<Cell><Data ss:Type="String">${xml(value)}</Data></Cell>`;
  const row = (cells: string[]) => `<Row>${cells.map(cell).join("")}</Row>`;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<?mso-application progid="Excel.Sheet"?>`,
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`,
    `<Worksheet ss:Name="${xml(sheetName)}">`,
    `<Table>`,
    row(header),
    ...rows.map(row),
    `</Table>`,
    `</Worksheet>`,
    `</Workbook>`,
  ].join("\n");
}
