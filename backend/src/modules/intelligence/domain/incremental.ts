import { IncrementalObservation, IncrementalResult, SaleRecord } from './types';

export const UNAVAILABLE_MESSAGE =
  'Incrementalidad no disponible: información insuficiente para establecer una estimación verificable';

/** Tamaño mínimo por celda (grupo × periodo) para aceptar una comparación DiD. */
export const MIN_SAMPLE_PER_CELL = 5;

const avg = (values: number[]): number =>
  Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;

const round = (n: number): number => Math.round(n * 100) / 100;

export interface IncrementalInput {
  /** Miembros de los grupos tratado y control (teléfonos normalizados). */
  treatedPhones: string[];
  controlPhones: string[];
  /** Ventas reales del periodo pre y durante (con importe final verificable). */
  sales: SaleRecord[];
  preStart: string;
  preEnd: string;
  duringStart: string;
  duringEnd: string;
  minSamplePerCell?: number;
}

/**
 * Diferencia en diferencias (DiD) sobre importe promedio de compra por cliente.
 * Nunca presenta todas las ventas asociadas a cupones como ventas incrementales.
 * Si falta información o el tamaño de muestra es insuficiente, devuelve
 * exactamente UNAVAILABLE_MESSAGE y ningún estimado numérico.
 */
export function computeIncrementality(input: IncrementalInput): IncrementalResult {
  const minCell = input.minSamplePerCell ?? MIN_SAMPLE_PER_CELL;
  const period = { pre: `${input.preStart}..${input.preEnd}`, during: `${input.duringStart}..${input.duringEnd}` };
  const limitations: string[] = [];
  const sampleSizes = {
    treatedPre: 0,
    treatedDuring: 0,
    controlPre: 0,
    controlDuring: 0,
  };
  const base: IncrementalResult = {
    available: false,
    unavailableMessage: UNAVAILABLE_MESSAGE,
    methodology: 'Diferencia en diferencias (DiD) sobre importe promedio por cliente, requiere grupo tratado y control comparable con observaciones en periodo pre y durante.',
    period,
    sampleSizes,
    metrics: null,
    limitations: [
      'No se asume que las ventas con cupón sean incrementales: se requiere comparación con grupo de control.',
    ],
  };

  const treated = new Set(input.treatedPhones.filter(Boolean));
  const control = new Set(input.controlPhones.filter(Boolean));
  if (treated.size < minCell || control.size < minCell) {
    limitations.push(`Tamaño mínimo de muestra por grupo: ${minCell} clientes (tratado=${treated.size}, control=${control.size}).`);
    return { ...base, limitations: [...base.limitations, ...limitations] };
  }
  const overlap = Array.from(treated).filter((p) => control.has(p));
  if (overlap.length > 0) {
    limitations.push(`Los grupos tratado y control comparten ${overlap.length} teléfono(s); la comparación no es válida.`);
    return { ...base, limitations: [...base.limitations, ...limitations] };
  }

  const preStart = new Date(input.preStart).getTime();
  const preEnd = new Date(input.preEnd).getTime();
  const duringStart = new Date(input.duringStart).getTime();
  const duringEnd = new Date(input.duringEnd).getTime();
  if (![preStart, preEnd, duringStart, duringEnd].every(Number.isFinite) || preStart >= preEnd || duringStart >= duringEnd || preEnd > duringStart) {
    limitations.push('Los periodos pre y durante no son válidos o se solapan.');
    return { ...base, limitations: [...base.limitations, ...limitations] };
  }

  const validSales = input.sales.filter((s) =>
    s.paymentStatus !== 'cancelled' && s.paymentStatus !== 'refunded' &&
    (s.finalAmount !== null || s.originalAmount !== null)
  );

  const collect = (phones: Set<string>, start: number, end: number): { totals: Map<string, number>; counts: Map<string, number>; margins: number[] } => {
    const totals = new Map<string, number>();
    const counts = new Map<string, number>();
    const margins: number[] = [];
    validSales.forEach((s) => {
      // Las ventas se atribuyen por contact_id resuelto desde el teléfono del grupo de control
      const key = s.contactId && phones.has(s.contactId) ? s.contactId : null;
      if (!key) return;
      const t = new Date(s.performedAt).getTime();
      if (!Number.isFinite(t) || t < start || t > end) return;
      const amount = s.finalAmount ?? s.originalAmount ?? 0;
      totals.set(key, (totals.get(key) || 0) + amount);
      counts.set(key, (counts.get(key) || 0) + 1);
      if (s.grossMargin !== null) margins.push(s.grossMargin);
    });
    return { totals, counts, margins };
  };

  // El grupo se identifica por contactId en sales (la importación de grupos resuelve phone -> contact_id).
  const treatedPre = collect(treated, preStart, preEnd);
  const treatedDuring = collect(treated, duringStart, duringEnd);
  const controlPre = collect(control, preStart, preEnd);
  const controlDuring = collect(control, duringStart, duringEnd);

  sampleSizes.treatedPre = treatedPre.totals.size;
  sampleSizes.treatedDuring = treatedDuring.totals.size;
  sampleSizes.controlPre = controlPre.totals.size;
  sampleSizes.controlDuring = controlDuring.totals.size;

  if (Object.values(sampleSizes).some((n) => n < minCell)) {
    limitations.push(`Se requieren al menos ${minCell} clientes compradores por celda para una estimación verificable (obtenido: ${JSON.stringify(sampleSizes)}).`);
    return { ...base, limitations: [...base.limitations, ...limitations] };
  }

  const obs: IncrementalObservation = {
    treatedPre: Array.from(treatedPre.totals.values()),
    treatedDuring: Array.from(treatedDuring.totals.values()),
    controlPre: Array.from(controlPre.totals.values()),
    controlDuring: Array.from(controlDuring.totals.values()),
  };
  const treatedPreAvg = avg(obs.treatedPre);
  const treatedDuringAvg = avg(obs.treatedDuring);
  const controlPreAvg = avg(obs.controlPre);
  const controlDuringAvg = avg(obs.controlDuring);
  const treatedDelta = round(treatedDuringAvg - treatedPreAvg);
  const controlDelta = round(controlDuringAvg - controlPreAvg);
  const didEstimate = round(treatedDelta - controlDelta);

  const meanCount = (counts: Map<string, number>) => avg(Array.from(counts.values()));
  const frequencyTreated = meanCount(treatedDuring.counts);
  const frequencyControl = meanCount(controlDuring.counts);

  const marginTotal = (margins: number[]) => margins.length ? round(margins.reduce((a, b) => a + b, 0)) : null;

  limitations.push(
    'La estimación DiD supone tendencias paralelas entre grupos; se requiere verificar equivalencia pre-campaña y composición de sedes.',
    'La asignación observacional no equivale a una prueba aleatorizada; se reporta como estimación con limitaciones.',
    'Solo se incluyen ventas confirmadas con importe verificable; las ventas sin importe se excluyen del cálculo.'
  );

  return {
    available: true,
    methodology: 'Diferencia en diferencias (DiD): (media_tratado_durante − media_tratado_pre) − (media_control_durante − media_control_pre), sobre importe por cliente comprador.',
    period,
    sampleSizes,
    metrics: {
      treatedPreAvg,
      treatedDuringAvg,
      controlPreAvg,
      controlDuringAvg,
      treatedDelta,
      controlDelta,
      didEstimate,
      incrementalBuyersDid: null,
      averageTicketTreated: treatedDuringAvg,
      averageTicketControl: controlDuringAvg,
      purchaseFrequencyTreated: frequencyTreated,
      purchaseFrequencyControl: frequencyControl,
      grossMarginTreated: marginTotal(treatedDuring.margins),
      grossMarginControl: marginTotal(controlDuring.margins),
    },
    limitations,
  };
}
