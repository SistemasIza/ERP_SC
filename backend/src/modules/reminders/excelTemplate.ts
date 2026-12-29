import ExcelJS from 'exceljs';

/**
 * Constructor de la plantilla Excel para generar recordatorios.
 * Usa ExcelJS (a diferencia de xlsx community) para poder aplicar colores,
 * formatos, validaciones, fórmulas y una hoja de instrucciones reales.
 */

export type TemplateColumnKind = 'phone' | 'date' | 'days' | 'text' | 'number';

export interface TemplateColumn {
  /** Nombre exacto del encabezado (debe coincidir con las variables {{...}} del template). */
  key: string;
  kind: TemplateColumnKind;
  /** Valor de ejemplo para las 3 primeras filas. */
  example: string | number | Date;
  /** Valores de ejemplo por fila (opcional, para plantillas dinámicas). */
  exampleByRow?: Array<string | number | Date>;
  /** Columna con la fecha de la fila (días = esa fecha − HOY()) cuando kind === 'days'. */
  dateRefKey?: string;
  /** Explicación mostrada en la hoja "Instrucciones" y como nota del encabezado. */
  description: string;
  required?: boolean;
  width?: number;
}

export interface BuildReminderTemplateOptions {
  columns: TemplateColumn[];
  title: string;
  subtitle: string;
}

const COLORS = {
  dark: 'FF065F46',
  primary: 'FF0D9488',
  white: 'FFFFFFFF',
  mint: 'FFECFDF5',
  sky: 'FFEFF8FF',
  skyAlt: 'FFF8FAFC',
  formula: 'FFD1FAE5',
  example: 'FFFEF3C7',
  amberText: 'FF92400E',
  slate: 'FF0F172A',
  muted: 'FF475569',
  border: 'FFCBD5E1',
  dangerBg: 'FFFEE2E2',
  dangerText: 'FF991B1B',
  warningBg: 'FFFEF3C7',
  warningText: 'FFB45309',
  successBg: 'FFD1FAE5',
  successText: 'FF065F46',
};

const DATA_FIRST_ROW = 5;
const EXAMPLE_ROWS = 3;
const TOTAL_DATA_ROWS = 200;
const DATA_LAST_ROW = DATA_FIRST_ROW + TOTAL_DATA_ROWS - 1;

const thinBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

const fill = (argb: string): ExcelJS.Fill => ({
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb },
});

const asDate = (date: Date | string): Date =>
  date instanceof Date
    ? new Date(date.getFullYear(), date.getMonth(), date.getDate())
    : new Date(`${String(date).replace(/(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1')}T00:00:00`);

/** Días desde hoy hasta la fecha indicada: fecha - HOY() (puede ser negativo). */
const daysFromToday = (date: Date | string): number => {
  const parsed = asDate(date);
  if (Number.isNaN(parsed.getTime())) return 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((parsed.getTime() - today.getTime()) / 86_400_000);
};

/** Serial de fecha de Excel como entero (sin componente horaria) para que celda-HOY() sea exacto. */
const toExcelDateSerial = (date: Date | string): number => {
  const d = asDate(date);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.round(
    (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86_400_000
  );
};

const colLetter = (index: number): string => {
  let n = index;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
};

function styleContactsSheet(ws: ExcelJS.Worksheet, opts: BuildReminderTemplateOptions): void {
  const { columns } = opts;
  const lastCol = columns.length;

  ws.columns = columns.map((c) => ({ width: c.width ?? Math.max(16, c.key.length + 10) }));

  // ── Fila 1: título ──
  ws.mergeCells(1, 1, 1, lastCol);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = opts.title;
  titleCell.fill = fill(COLORS.dark);
  titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: COLORS.white } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 36;

  // ── Fila 2: instrucción rápida ──
  ws.mergeCells(2, 1, 2, lastCol);
  const subCell = ws.getCell(2, 1);
  subCell.value = opts.subtitle;
  subCell.fill = fill(COLORS.mint);
  subCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.dark } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  ws.getRow(2).height = 36;

  // ── Fila 3: leyenda de colores directamente sobre la hoja ──
  const legend: Array<{ text: string; color: string; textColor: string; span: number }> = [
    { text: 'AZUL CLARO = datos a llenar', color: COLORS.sky, textColor: COLORS.slate, span: 2 },
    { text: 'VERDE CLARO = calculado solo', color: COLORS.formula, textColor: COLORS.dark, span: 2 },
    { text: 'ÁMBAR = ejemplo (borrar)', color: COLORS.example, textColor: COLORS.amberText, span: 2 },
  ];
  let legendCol = 1;
  ws.getRow(3).height = 22;
  for (const item of legend) {
    const span = Math.min(item.span, Math.max(1, lastCol - legendCol + 1));
    if (span <= 0) break;
    if (span > 1) ws.mergeCells(3, legendCol, 3, legendCol + span - 1);
    for (let c = legendCol; c < legendCol + span; c++) {
      ws.getCell(3, c).fill = fill(item.color);
      ws.getCell(3, c).border = thinBorder;
    }
    const cell = ws.getCell(3, legendCol);
    cell.value = item.text;
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: item.textColor } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    legendCol += span;
  }

  // ── Fila 4: encabezados (nombres exactos, requeridos por el parser) ──
  const headerRow = ws.getRow(4);
  headerRow.height = 30;
  columns.forEach((c, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = c.key;
    cell.fill = fill(idx === 0 ? COLORS.dark : COLORS.primary);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      ...thinBorder,
      right: { style: 'medium', color: { argb: COLORS.dark } },
    };
    cell.note = `${c.required ? 'OBLIGATORIO. ' : ''}${c.description}`;
  });

  const dateColIndex = columns.findIndex((c) => c.kind === 'date') + 1;
  const daysCols = columns
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => c.kind === 'days');

  // ── Filas de datos (3 ejemplos + filas listas para llenar) ──
  for (let r = DATA_FIRST_ROW; r <= DATA_LAST_ROW; r++) {
    const row = ws.getRow(r);
    row.height = 22;
    const isExample = r < DATA_FIRST_ROW + EXAMPLE_ROWS;
    const alt = (r - DATA_FIRST_ROW) % 2 === 1;

    columns.forEach((c, idx) => {
      const cell = row.getCell(idx + 1);
      const isFormula = c.kind === 'days';
      cell.fill = fill(isFormula ? COLORS.formula : isExample ? COLORS.example : alt ? COLORS.sky : COLORS.skyAlt);
      cell.border = thinBorder;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: isFormula || (isExample && c.required),
        color: { argb: isFormula ? COLORS.dark : isExample ? COLORS.amberText : COLORS.slate },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: c.kind === 'number' || c.kind === 'days' ? 'center' : 'left',
      };

      if (c.kind === 'phone' || c.kind === 'text') cell.numFmt = '@';
      if (c.kind === 'date') cell.numFmt = 'dd/mm/yyyy';
      if (c.kind === 'number') cell.numFmt = '0.00';
      if (c.kind === 'days') cell.numFmt = '0';

      if (isExample) {
        if (c.kind === 'days') {
          const dateKey = c.dateRefKey || columns[dateColIndex - 1]?.key;
          const dateIdx = columns.findIndex((col) => col.key === dateKey);
          const dateExample = dateIdx >= 0
            ? columns[dateIdx].exampleByRow?.[r - DATA_FIRST_ROW] ?? columns[dateIdx].example
            : undefined;
          const cached = dateExample !== undefined ? daysFromToday(dateExample as Date | string) : 0;
          const dateCellRef = `${colLetter(dateIdx + 1)}${r}`;
          cell.value = { formula: `IF(${dateCellRef}="","",${dateCellRef}-TODAY())`, result: cached };
        } else {
          const example = c.exampleByRow?.[r - DATA_FIRST_ROW] ?? c.example;
          cell.value = c.kind === 'date' ? toExcelDateSerial(example as Date | string) : example;
        }
      } else if (c.kind === 'days') {
        const dateKey = c.dateRefKey || columns[dateColIndex - 1]?.key;
        const dateIdx = columns.findIndex((col) => col.key === dateKey);
        const dateCellRef = `${colLetter(dateIdx + 1)}${r}`;
        cell.value = { formula: `IF(${dateCellRef}="","",${dateCellRef}-TODAY())` };
      }
    });
  }

  // ── Vistas, filtros y validaciones ──
  ws.views = [{ state: 'frozen', ySplit: 4, xSplit: 1 }];
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: DATA_LAST_ROW, column: lastCol } };

  const phoneIdx = columns.findIndex((c) => c.kind === 'phone') + 1;
  if (phoneIdx > 0) {
    const range = `${colLetter(phoneIdx)}${DATA_FIRST_ROW}:${colLetter(phoneIdx)}${DATA_LAST_ROW}`;
    (ws as any).dataValidations.add(range, {
      type: 'textLength',
      operator: 'greaterThanOrEqual',
      formulae: ['9'],
      allowBlank: true,
      showErrorMessage: false,
      showInputMessage: true,
      promptTitle: 'Teléfono / celular',
      prompt: 'Escribe el número a 9 dígitos, sin espacios, guiones ni +51. Ejemplo: 999888777',
    });
  }

  columns.forEach((c, idx) => {
    if (c.kind !== 'date') return;
    const range = `${colLetter(idx + 1)}${DATA_FIRST_ROW}:${colLetter(idx + 1)}${DATA_LAST_ROW}`;
    (ws as any).dataValidations.add(range, {
      type: 'date',
      operator: 'between',
      formulae: [new Date(2000, 0, 1), new Date(2100, 11, 31)],
      allowBlank: true,
      showErrorMessage: false,
      showInputMessage: true,
      promptTitle: c.key,
      prompt: 'Escribe la fecha en formato dd/mm/yyyy (ejemplo: 15/08/2026). La columna Días se calcula sola.',
    });
  });

  daysCols.forEach(({ c, idx }) => {
    const range = `${colLetter(idx + 1)}${DATA_FIRST_ROW}:${colLetter(idx + 1)}${DATA_LAST_ROW}`;
    (ws as any).dataValidations.add(range, {
      type: 'custom',
      formulas: ['TRUE'],
      allowBlank: true,
      showErrorMessage: false,
      showInputMessage: true,
      promptTitle: 'Columna calculada',
      prompt: `No la edites: se calcula con (${c.dateRefKey || columns[dateColIndex - 1]?.key || 'fecha'} de esta fila) - HOY().`,
    });
    ws.addConditionalFormatting({
      ref: range,
      rules: [
        {
          type: 'cellIs',
          operator: 'lessThan',
          formulae: ['0'],
          priority: 1,
          style: {
            fill: fill(COLORS.dangerBg),
            font: { bold: true, color: { argb: COLORS.dangerText } },
          },
        },
        {
          type: 'cellIs',
          operator: 'between',
          formulae: ['0', '7'],
          priority: 2,
          style: {
            fill: fill(COLORS.warningBg),
            font: { bold: true, color: { argb: COLORS.warningText } },
          },
        },
        {
          type: 'cellIs',
          operator: 'greaterThan',
          formulae: ['7'],
          priority: 3,
          style: {
            fill: fill(COLORS.successBg),
            font: { bold: true, color: { argb: COLORS.successText } },
          },
        },
      ],
    });
  });

  ws.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9,
    printTitlesRow: '1:4',
  };
}

function styleInstructionsSheet(ws: ExcelJS.Worksheet, opts: BuildReminderTemplateOptions): void {
  const { columns } = opts;
  ws.columns = [
    { width: 26 },
    { width: 26 },
    { width: 66 },
    { width: 16 },
  ];

  const daysCol = columns.find((c) => c.kind === 'days');
  const dateCol = columns.find((c) => c.kind === 'date');
  const dateKey = daysCol?.dateRefKey || dateCol?.key || 'fecha_revision';
  const dateLetter = colLetter(columns.findIndex((c) => c.key === dateKey) + 1 || 1);
  const daysLetter = daysCol ? colLetter(columns.findIndex((c) => c.key === daysCol.key) + 1) : 'F';

  let row = 1;
  const banner = (text: string, bg: string, fg: string, height: number, size = 14) => {
    ws.mergeCells(row, 1, row, 4);
    const cell = ws.getCell(row, 1);
    cell.value = text;
    cell.fill = fill(bg);
    cell.font = { name: 'Calibri', size, bold: true, color: { argb: fg } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    ws.getRow(row).height = height;
    row++;
  };
  const section = (text: string) => banner(text, COLORS.dark, COLORS.white, 28, 11);
  const line = (text: string, bg = COLORS.white, bold = false, color = COLORS.slate) => {
    ws.mergeCells(row, 1, row, 4);
    const cell = ws.getCell(row, 1);
    cell.value = text;
    cell.fill = fill(bg);
    cell.font = { name: 'Calibri', size: 10, bold, color: { argb: color } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    for (let c = 1; c <= 4; c++) ws.getCell(row, c).border = thinBorder;
    ws.getRow(row).height = 24;
    row++;
  };

  banner('CÓMO LLENAR LA PLANTILLA DE RECORDATORIOS', COLORS.dark, COLORS.white, 38, 15);
  banner('Guía rápida · Hoja "Contactos" · Guarda el archivo como .xlsx antes de subirlo', COLORS.mint, COLORS.dark, 26, 10);
  row++;

  section('1. COLORES DE LA PLANTILLA');
  const legendRows: Array<[string, string, string]> = [
    [COLORS.sky, 'Azul claro', 'Celdas que DEBES llenar con los datos de cada cliente.'],
    [COLORS.formula, 'Verde claro', 'Columna calculada automáticamente con la fórmula. NO la edites.'],
    [COLORS.example, 'Ámbar', 'Filas de ejemplo. Bórralas o reemplázalas con datos reales antes de subir.'],
    [COLORS.dark, 'Verde oscuro', 'Encabezados. No cambies los nombres ni el orden de las columnas.'],
  ];
  for (const [color, name, desc] of legendRows) {
    ws.getCell(row, 1).fill = fill(color);
    ws.getCell(row, 1).border = thinBorder;
    ws.getCell(row, 1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: color === COLORS.dark ? COLORS.white : COLORS.slate } };
    ws.getCell(row, 1).alignment = { vertical: 'middle', horizontal: 'center' };
    ws.mergeCells(row, 2, row, 4);
    const cell = ws.getCell(row, 2);
    cell.value = `${name}: ${desc}`;
    cell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.slate } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    cell.border = thinBorder;
    ws.getRow(row).height = 24;
    row++;
  }
  row++;

  section('2. PASO A PASO');
  const steps = [
    '1. Descarga el archivo y ábrelo en Excel o Google Sheets.',
    '2. Borra las 3 filas de ejemplo (ámbar) o sobrescríbelas con tus contactos reales.',
    '3. En "telefono" escribe solo los 9 dígitos del celular, sin espacios, guiones ni +51 (ej. 999888777).',
    `4. Completa las demás columnas de cada fila; en "${dateKey}" usa formato de fecha dd/mm/yyyy (ej. 15/08/2026).`,
    daysCol
      ? `5. La columna "${daysCol.key}" se calcula sola: ${dateKey} de esa misma fila - HOY(). No escribas nada en ella.`
      : '5. Guarda los datos tal como aparecen; respeta los formatos de fecha y número.',
    '6. Verifica que ningún teléfono quede vacío, guarda como .xlsx y súbelo en el paso 1 del recordatorio.',
  ];
  steps.forEach((s, idx) => line(s, idx % 2 ? COLORS.skyAlt : COLORS.white));
  row++;

  section('3. QUÉ VA EN CADA COLUMNA');
  const colsHeader = ['Columna', 'Campo', 'Cómo llenarlo', 'Obligatorio'];
  colsHeader.forEach((h, idx) => {
    const cell = ws.getCell(row, idx + 1);
    cell.value = h;
    cell.fill = fill(COLORS.primary);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: idx === 3 ? 'center' : 'left', indent: idx === 3 ? 0 : 1 };
    cell.border = thinBorder;
  });
  ws.getRow(row).height = 24;
  row++;

  columns.forEach((c, idx) => {
    const values = [colLetter(idx + 1), c.key, c.description, c.required ? 'SÍ' : 'No'];
    values.forEach((v, cellIdx) => {
      const cell = ws.getCell(row, cellIdx + 1);
      cell.value = v;
      cell.fill = fill(c.kind === 'days' ? COLORS.formula : idx % 2 ? COLORS.skyAlt : COLORS.white);
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: cellIdx === 1 || (cellIdx === 3 && Boolean(c.required)),
        color: { argb: c.kind === 'days' ? COLORS.dark : COLORS.slate },
      };
      cell.alignment = { vertical: 'middle', horizontal: cellIdx === 3 ? 'center' : 'left', indent: cellIdx === 3 ? 0 : 1, wrapText: true };
      cell.border = thinBorder;
    });
    ws.getRow(row).height = 28;
    row++;
  });
  row++;

  if (daysCol) {
    section('4. FÓRMULA DE LA COLUMNA DÍAS');
    line(`Resultado = la fecha escrita en esa fila − día de hoy (${daysLetter} = ${dateLetter} - HOY()).`, COLORS.formula, true, COLORS.dark);
    line(`Fórmula en Excel español: =SI(${dateLetter}5="";"";${dateLetter}5-HOY())`, COLORS.mint, false, COLORS.dark);
    line(`Fórmula en Excel inglés / Google Sheets: =IF(${dateLetter}5="","",${dateLetter}5-TODAY())`, COLORS.white);
    line('Positivo = faltan días para esa fecha · 0 = es hoy · Negativo = la fecha ya pasó. Si la celda de fecha está vacía, el resultado queda vacío. Se recalcula solo cada día al abrir el archivo.', COLORS.skyAlt);
    row++;
  }

  section(daysCol ? '5. ANTES DE SUBIR EL ARCHIVO' : '4. ANTES DE SUBIR EL ARCHIVO');
  line('✓ Borraste o reemplazaste las filas de ejemplo (ámbar).', COLORS.mint);
  line('✓ No modificaste los nombres de encabezado ni el orden de las columnas.', COLORS.white);
  line('✓ Guardaste el archivo en formato .xlsx.', COLORS.mint);
  line('✓ El sistema lee únicamente la hoja "Contactos"; esta hoja de instrucciones es solo de ayuda.', COLORS.white);
  ws.pageSetup = { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
}

export async function buildReminderTemplateWorkbook(opts: BuildReminderTemplateOptions): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ERP SC — Recordatorios';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const wsContacts = wb.addWorksheet('Contactos', {
    properties: { defaultRowHeight: 22 },
    views: [{ state: 'frozen', ySplit: 4, xSplit: 1 }],
  });
  styleContactsSheet(wsContacts, opts);

  const wsInstructions = wb.addWorksheet('Instrucciones');
  styleInstructionsSheet(wsInstructions, opts);

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/** Plantilla estándar del módulo de recordatorios. */
export async function buildStandardReminderTemplate(): Promise<Buffer> {
  const base = new Date();
  const daysAhead = (n: number) => {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    d.setHours(0, 0, 0, 0);
    return d;
  };

  const columns: TemplateColumn[] = [
    {
      key: 'telefono',
      kind: 'phone',
      example: '999888777',
      description: 'Celular del cliente a 9 dígitos, sin espacios ni +51. El sistema agrega el prefijo 51 automáticamente.',
      required: true,
      width: 18,
    },
    {
      key: 'nombre_completo',
      kind: 'text',
      example: 'Juan Pérez García',
      description: 'Nombre y apellidos del cliente tal como debe aparecer en el mensaje.',
      width: 28,
    },
    {
      key: 'placa',
      kind: 'text',
      example: 'ABC-123',
      description: 'Placa del vehículo asociada al recordatorio.',
      width: 16,
    },
    {
      key: 'dni',
      kind: 'text',
      example: '45678901',
      description: 'Número de DNI del cliente (sin puntos ni espacios).',
      width: 16,
    },
    {
      key: 'fecha_revision',
      kind: 'date',
      example: daysAhead(37),
      exampleByRow: [daysAhead(37), daysAhead(32), daysAhead(27)],
      description: 'Fecha de la última revisión o fecha de referencia, en formato dd/mm/yyyy (ej. 15/08/2026).',
      width: 20,
    },
    {
      key: 'dias',
      kind: 'days',
      dateRefKey: 'fecha_revision',
      example: 37,
      description: 'Calculado automáticamente: fecha_revision de esta fila - HOY(). No editar.',
      width: 14,
    },
  ];

  return buildReminderTemplateWorkbook({
    columns,
    title: 'PLANTILLA DE RECORDATORIOS — RELLENA LOS DATOS DE TUS CLIENTES',
    subtitle: 'Borra las 3 filas de ejemplo (ámbar) · Escribe la fecha en dd/mm/yyyy · La columna "dias" se calcula sola: fecha_revision - HOY()',
  });
}

/** Plantilla dinámica generada a partir de las variables del template de Meta. */
export async function buildDynamicReminderTemplate(variables: string[], templateName?: string): Promise<Buffer> {
  const base = new Date();
  const daysAhead = (n: number) => {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    d.setHours(0, 0, 0, 0);
    return d;
  };

  const isDateLike = (v: string) => /fecha|fec\.?|date|vence|vencimiento|revis|nacimiento|nac\b/i.test(v);
  const isDaysLike = (v: string) => /^d[ií]as?$|_d[ií]as?$|^days?$/i.test(v);

  let variableList = [...variables.map((v) => String(v).trim()).filter(Boolean)];
  const hasDays = variableList.some(isDaysLike);
  const dateVar = variableList.find(isDateLike);

  // Si el template pide "dias" pero no hay ninguna columna de fecha, añadimos
  // fecha_revision para que la fórmula tenga de dónde restar.
  if (hasDays && !dateVar && !variableList.includes('fecha_revision')) {
    variableList.push('fecha_revision');
  }
  const effectiveDateVar = variableList.find(isDateLike) || 'fecha_revision';

  const sampleNames = ['Juan Pérez', 'María López', 'Carlos Rodríguez'];
  const samplePlates = ['ABC-123', 'XYZ-456', 'DEF-789'];
  const sampleDnis = ['45678901', '12345678', '87654321'];

  const exampleFor = (v: string, rowIdx: number): string | number | Date => {
    const lower = v.toLowerCase();
    if (lower.includes('nom') || lower.includes('cli')) return sampleNames[rowIdx];
    if (lower.includes('plac') || lower.includes('veh')) return samplePlates[rowIdx];
    if (isDateLike(v)) return daysAhead(37 - rowIdx * 5);
    if (lower.includes('dni') || lower.includes('doc')) return sampleDnis[rowIdx];
    if (lower.includes('monto') || lower.includes('precio')) return '150.00';
    if (isDaysLike(v)) return 37 - rowIdx * 5;
    return `Valor ${v}`;
  };

  const columns: TemplateColumn[] = [
    {
      key: 'telefono',
      kind: 'phone',
      example: ['999888777', '999777666', '999666555'][0],
      description: 'Celular del cliente a 9 dígitos, sin espacios ni +51.',
      required: true,
      width: 18,
    },
    ...variableList.map((v) => {
      const kind: TemplateColumnKind = isDaysLike(v)
        ? 'days'
        : isDateLike(v)
          ? 'date'
          : /monto|precio|total|importe/i.test(v)
            ? 'number'
            : 'text';
      return {
        key: v,
        kind,
        example: exampleFor(v, 0),
        exampleByRow: [0, 1, 2].map((i) => exampleFor(v, i)),
        dateRefKey: kind === 'days' ? effectiveDateVar : undefined,
        description:
          kind === 'days'
            ? `Calculado automáticamente: ${effectiveDateVar} de esta fila - HOY(). No editar.`
            : isDateLike(v)
              ? 'Fecha en formato dd/mm/yyyy (ej. 15/08/2026).'
              : `Valor que reemplazará a {{${v}}} en el mensaje.`,
        width: Math.max(18, Math.min(32, v.length + 10)),
      };
    }),
  ];
  columns[0].exampleByRow = ['999888777', '999777666', '999666555'];

  return buildReminderTemplateWorkbook({
    columns,
    title: `PLANTILLA "${(templateName || 'RECORDATORIO').toUpperCase()}" — RELLENA LOS DATOS`,
    subtitle: 'Borra las 3 filas de ejemplo (ámbar) · Fechas en dd/mm/yyyy · La columna de días se calcula sola: fecha - HOY()',
  });
}
