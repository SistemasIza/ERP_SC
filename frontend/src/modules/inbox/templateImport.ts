export interface TemplateButton {
  type: string;
  text?: string;
  phone_number?: string;
  url?: string;
  example?: unknown;
  [key: string]: unknown;
}

export interface TemplateComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
  format?: string;
  text?: string;
  buttons?: TemplateButton[];
  example?: any;
  [key: string]: unknown;
}

export interface TemplatePayload {
  name: string;
  category: string;
  language: string;
  components: TemplateComponent[];
  parameter_format?: 'named' | 'positional';
}

export interface TemplateImportRow {
  index: number;
  template: TemplatePayload | null;
  errors: string[];
  duplicate?: boolean;
  status?: 'pending' | 'sending' | 'created' | 'error';
  error?: string;
}

export interface TemplateImportResult {
  fileName: string;
  format: 'json' | 'csv';
  rows: TemplateImportRow[];
}

const CATEGORIES = new Set(['MARKETING', 'UTILITY', 'AUTHENTICATION']);
const COMPONENT_TYPES = new Set(['HEADER', 'BODY', 'FOOTER', 'BUTTONS']);
const MAX_FILE_SIZE = 1024 * 1024;

const asRecord = (value: unknown): Record<string, any> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;

const namedVariables = (text: string) => {
  const variables: string[] = [];
  for (const match of text.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g)) {
    if (!variables.includes(match[1])) variables.push(match[1]);
  }
  return variables;
};

const positionalVariables = (text: string) => {
  const variables: string[] = [];
  for (const match of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    if (!variables.includes(match[1])) variables.push(match[1]);
  }
  return variables;
};

const stringValue = (...values: unknown[]) => values.find(value => typeof value === 'string') as string | undefined;

const normalizeButtons = (value: unknown): TemplateButton[] => {
  let parsed = value;
  if (typeof parsed === 'string') {
    const text = parsed.trim();
    if (!text) return [];
    try {
      parsed = JSON.parse(text);
    } catch {
      return text.split('|').map(item => ({ type: 'QUICK_REPLY', text: item.trim() })).filter(button => button.text);
    }
  }

  if (!Array.isArray(parsed)) return [];
  return parsed.map(item => {
    if (typeof item === 'string') return { type: 'QUICK_REPLY', text: item };
    const button = asRecord(item);
    if (!button) return { type: 'QUICK_REPLY', text: '' };
    return { ...button, type: String(button.type || 'QUICK_REPLY').toUpperCase() };
  });
};

const buildSimpleComponents = (raw: Record<string, any>): TemplateComponent[] => {
  const components: TemplateComponent[] = [];
  const headerText = stringValue(raw.header, raw.headerText)?.trim();
  const bodyText = stringValue(raw.body, raw.bodyText, raw.content, raw.message)?.trim();
  const footerText = stringValue(raw.footer, raw.footerText)?.trim();

  if (headerText) components.push({ type: 'HEADER', format: 'TEXT', text: headerText });
  if (bodyText) components.push({ type: 'BODY', text: bodyText });
  if (footerText) components.push({ type: 'FOOTER', text: footerText });

  const buttons = normalizeButtons(raw.buttons);
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons });

  const examples = asRecord(raw.variable_examples || raw.examples) || {};
  const header = components.find(component => component.type === 'HEADER');
  const body = components.find(component => component.type === 'BODY');
  const headerNamed = headerText ? namedVariables(headerText) : [];
  const bodyNamed = bodyText ? namedVariables(bodyText) : [];
  const headerPositional = headerText ? positionalVariables(headerText) : [];
  const bodyPositional = bodyText ? positionalVariables(bodyText) : [];

  if (headerNamed.length && header) {
    header.example = {
      header_text_named_params: headerNamed.map(name => ({
        param_name: name,
        example: String(examples[name] || `Ej. ${name.replace(/_/g, ' ')}`),
      })),
    };
  }
  if (bodyNamed.length && body) {
    body.example = {
      body_text_named_params: bodyNamed.map(name => ({
        param_name: name,
        example: String(examples[name] || `Ej. ${name.replace(/_/g, ' ')}`),
      })),
    };
  }
  if (headerPositional.length && header) {
    header.example = { header_text: headerPositional.map(number => String(examples[number] || `Ejemplo ${number}`)) };
  }
  if (bodyPositional.length && body) {
    body.example = { body_text: bodyPositional.map(number => String(examples[number] || `Ejemplo ${number}`)) };
  }

  return components;
};

const normalizeComponents = (raw: Record<string, any>): TemplateComponent[] => {
  if (raw.components === undefined) return buildSimpleComponents(raw);
  if (!Array.isArray(raw.components)) throw new Error('components debe ser una lista válida.');

  return raw.components.map(item => {
    const component = asRecord(item);
    if (!component) throw new Error('Cada componente debe ser un objeto.');
    const type = String(component.type || '').toUpperCase();
    if (!COMPONENT_TYPES.has(type)) throw new Error(`Tipo de componente no admitido: ${type || 'vacío'}.`);
    const normalized: TemplateComponent = { ...component, type: type as TemplateComponent['type'] };
    if (component.format) normalized.format = String(component.format).toUpperCase();
    if (Array.isArray(component.buttons)) normalized.buttons = normalizeButtons(component.buttons);
    return normalized;
  });
};

const validatePayload = (raw: Record<string, any>, components: TemplateComponent[]): string[] => {
  const errors: string[] = [];
  const name = String(raw.name || '').trim();
  const category = String(raw.category || '').trim().toUpperCase();
  const language = String(raw.language || '').trim();
  const parameterFormat = raw.parameter_format ? String(raw.parameter_format).toLowerCase() : undefined;

  if (!name) errors.push('Falta el nombre.');
  else if (!/^[a-z0-9_]+$/.test(name)) errors.push('El nombre solo admite minúsculas, números y guiones bajos.');
  else if (name.length > 512) errors.push('El nombre supera los 512 caracteres.');
  if (!CATEGORIES.has(category)) errors.push('La categoría debe ser MARKETING, UTILITY o AUTHENTICATION.');
  if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) errors.push('El idioma debe usar un formato como es, es_PE o en_US.');
  if (parameterFormat && parameterFormat !== 'named' && parameterFormat !== 'positional') {
    errors.push('parameter_format debe ser named o positional.');
  }
  if (!components.length) errors.push('Falta el cuerpo del mensaje.');

  const bodyComponents = components.filter(component => component.type === 'BODY');
  if (bodyComponents.length !== 1) errors.push('Debe existir exactamente un componente BODY.');
  for (const type of ['HEADER', 'FOOTER', 'BUTTONS'] as const) {
    if (components.filter(component => component.type === type).length > 1) errors.push(`Solo puede existir un componente ${type}.`);
  }

  for (const component of components) {
    if (component.type === 'BODY') {
      if (!component.text?.trim()) errors.push('El cuerpo del mensaje está vacío.');
      else if (component.text.length > 1024) errors.push('El cuerpo del mensaje supera los 1024 caracteres.');
    }
    if (component.type === 'HEADER' && component.format === 'TEXT') {
      if (!component.text?.trim()) errors.push('El encabezado de texto está vacío.');
      else if (component.text.length > 60) errors.push('El encabezado supera los 60 caracteres.');
    }
    if (component.type === 'FOOTER') {
      if (!component.text?.trim()) errors.push('El pie de página está vacío.');
      else if (component.text.length > 60) errors.push('El pie de página supera los 60 caracteres.');
    }
    if (component.type === 'BUTTONS') {
      if (!component.buttons?.length) errors.push('El componente BUTTONS no contiene botones.');
      else if (component.buttons.length > 10) errors.push('No se admiten más de 10 botones.');
      for (const button of component.buttons) {
        if (!button.type) errors.push('Un botón no tiene tipo.');
        if (button.text && button.text.length > 25) errors.push('El texto de un botón supera los 25 caracteres.');
        if (button.type === 'PHONE_NUMBER' && (!button.phone_number || String(button.phone_number).length > 20)) {
          errors.push('El botón de teléfono requiere un número de hasta 20 caracteres.');
        }
        if (button.type === 'URL' && (!button.url || String(button.url).length > 2000)) {
          errors.push('El botón URL requiere una dirección de hasta 2000 caracteres.');
        }
      }
    }
  }

  const text = components.map(component => component.text || '').join('\n');
  const hasNamed = namedVariables(text).length > 0;
  const hasPositional = positionalVariables(text).length > 0;
  if (hasNamed && hasPositional) errors.push('No mezcles variables nombradas {{nombre}} con posicionales {{1}}.');
  if (parameterFormat === 'named' && hasPositional) errors.push('parameter_format named no admite variables posicionales.');
  if (parameterFormat === 'positional' && hasNamed) errors.push('parameter_format positional no admite variables nombradas.');

  return errors;
};

const normalizeRow = (value: unknown, index: number): TemplateImportRow => {
  const raw = asRecord(value);
  if (!raw) return { index, template: null, errors: ['La fila no es un objeto válido.'] };

  try {
    const components = normalizeComponents(raw);
    const errors = validatePayload(raw, components);
    const hasNamed = components.some(component => namedVariables(component.text || '').length > 0);
    const hasPositional = components.some(component => positionalVariables(component.text || '').length > 0);
    const parameterFormat = raw.parameter_format
      ? String(raw.parameter_format).toLowerCase()
      : hasNamed ? 'named' : hasPositional ? 'positional' : undefined;

    return {
      index,
      errors,
      template: errors.length ? null : {
        name: String(raw.name).trim(),
        category: String(raw.category).trim().toUpperCase(),
        language: String(raw.language).trim(),
        components,
        ...(parameterFormat ? { parameter_format: parameterFormat as 'named' | 'positional' } : {}),
      },
    };
  } catch (error: any) {
    return { index, template: null, errors: [error.message || 'No se pudo leer la plantilla.'] };
  }
};

const parseCsv = (text: string, delimiter = ','): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && !field) quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || (char === '\r' && text[index + 1] === '\n')) {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (char === '\r') index += 1;
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('El CSV tiene comillas sin cerrar.');
  row.push(field);
  rows.push(row);
  return rows.filter(values => values.some(value => value.trim()));
};

const normalizeHeader = (value: string) => value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s-]+/g, '_');

const CSV_ALIASES: Record<string, string> = {
  name: 'name',
  nombre: 'name',
  category: 'category',
  categoria: 'category',
  language: 'language',
  idioma: 'language',
  header: 'header',
  encabezado: 'header',
  header_text: 'header',
  body: 'body',
  bodytext: 'body',
  body_text: 'body',
  content: 'body',
  contenido: 'body',
  cuerpo: 'body',
  footer: 'footer',
  footertext: 'footer',
  footer_text: 'footer',
  pie: 'footer',
  buttons: 'buttons',
  botones: 'buttons',
  parameter_format: 'parameter_format',
  variable_examples: 'variable_examples',
};

const parseCsvRows = (text: string): TemplateImportRow[] => {
  const csvText = text.replace(/^\uFEFF/, '');
  const firstLine = csvText.split(/\r?\n/, 1)[0] || '';
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const rows = parseCsv(csvText, delimiter);
  if (rows.length < 2) throw new Error('El CSV debe incluir encabezados y al menos una plantilla.');
  const headers = rows[0].map(header => CSV_ALIASES[normalizeHeader(header)] || normalizeHeader(header));
  const required = ['name', 'category', 'language', 'body'];
  const missing = required.filter(header => !headers.includes(header));
  if (missing.length) throw new Error(`Faltan columnas obligatorias: ${missing.join(', ')}.`);

  return rows.slice(1).map((values, offset) => {
    const raw: Record<string, any> = {};
    headers.forEach((header, index) => {
      const key = CSV_ALIASES[header];
      if (key) raw[key] = values[index]?.trim() || '';
    });
    if (raw.variable_examples) {
      try {
        raw.variable_examples = JSON.parse(raw.variable_examples);
      } catch {
        raw.variable_examples = {};
      }
    }
    return normalizeRow(raw, offset + 1);
  });
};

const markDuplicates = (rows: TemplateImportRow[]) => {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.template || row.errors.length) continue;
    const key = `${row.template.name}:${row.template.language}`.toLowerCase();
    if (seen.has(key)) row.errors.push('La plantilla está duplicada dentro del archivo.');
    else seen.add(key);
  }
  return rows;
};

export const parseTemplateFile = async (file: File): Promise<TemplateImportResult> => {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension !== 'json' && extension !== 'csv') throw new Error('Selecciona un archivo JSON o CSV.');
  if (file.size > MAX_FILE_SIZE) throw new Error('El archivo supera el límite de 1 MB.');

  const text = await file.text();
  let rows: TemplateImportRow[];
  if (extension === 'csv') {
    rows = parseCsvRows(text);
  } else {
    let parsed: any;
    try {
      parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('El archivo no contiene JSON válido.');
    }
    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.templates)
        ? parsed.templates
        : Array.isArray(parsed?.data)
          ? parsed.data
          : [parsed];
    rows = items.map((item: unknown, index: number) => normalizeRow(item, index + 1));
  }

  return { fileName: file.name, format: extension, rows: markDuplicates(rows) };
};

export const templateKey = (template: Pick<TemplatePayload, 'name' | 'language'>) =>
  `${template.name}:${template.language}`.toLowerCase();

export const TEMPLATE_IMPORT_EXAMPLE = JSON.stringify([
  {
    name: 'recordatorio_revision',
    category: 'UTILITY',
    language: 'es_PE',
    header: 'Revisión técnica',
    body: 'Hola {{nombre}}, su vehículo {{placa}} vence el {{fecha}}.',
    footer: 'RTP San Cristóbal',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Consultar sede' },
      { type: 'URL', text: 'Ver información', url: 'https://example.com/revision' },
    ],
    variable_examples: {
      nombre: 'Juan Pérez',
      placa: 'ABC-123',
      fecha: '15/12/2026',
    },
  },
], null, 2);
