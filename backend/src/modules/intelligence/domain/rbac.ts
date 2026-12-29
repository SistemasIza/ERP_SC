import { NextFunction, Request, Response } from 'express';
import { IntelligenceAction, ROLE_LABELS, Role } from './types';

const ALL: IntelligenceAction[] = [
  'dashboard:view', 'reconciliation:view', 'reconciliation:run', 'reconciliation:export',
  'campaign:view', 'campaign:manage', 'coupon:view', 'coupon:create', 'coupon:redeem',
  'coupon:void', 'sales:import', 'incrementality:view', 'manual_adjustment', 'audit:view',
];

const READ_ONLY: IntelligenceAction[] = [
  'dashboard:view', 'reconciliation:view', 'campaign:view', 'coupon:view',
  'incrementality:view', 'audit:view',
];

/**
 * Matriz de permisos por rol empresarial.
 * Los roles legacy conservan acceso acotado para mantener compatibilidad.
 */
export const ROLE_PERMISSIONS: Record<string, IntelligenceAction[]> = {
  super_admin: ALL,
  admin: ALL,
  gerencia: [
    ...READ_ONLY,
    'reconciliation:run', 'reconciliation:export', 'campaign:manage',
    'manual_adjustment',
  ],
  comercial: [
    'dashboard:view', 'reconciliation:view', 'reconciliation:export',
    'campaign:view', 'campaign:manage', 'coupon:view', 'coupon:create',
    'coupon:redeem', 'incrementality:view',
  ],
  contabilidad: [
    'dashboard:view', 'reconciliation:view', 'reconciliation:run', 'reconciliation:export',
    'campaign:view', 'coupon:view', 'sales:import', 'incrementality:view',
    'manual_adjustment', 'audit:view',
  ],
  supervisor_sede: [
    'dashboard:view', 'reconciliation:view', 'reconciliation:export',
    'campaign:view', 'coupon:view', 'coupon:redeem',
  ],
  auditor: READ_ONLY,
  // Compatibilidad con roles existentes del CRM
  empresa: ROLE_PERMISSIONS_GERENCIA(),
  staff: ['dashboard:view', 'reconciliation:view', 'campaign:view', 'coupon:view'],
  agent: ['coupon:view'],
};

function ROLE_PERMISSIONS_GERENCIA(): IntelligenceAction[] {
  return [
    ...READ_ONLY,
    'reconciliation:run', 'reconciliation:export', 'campaign:manage',
    'coupon:create', 'coupon:redeem', 'manual_adjustment',
  ];
}

export function hasPermission(role: string | null | undefined, action: IntelligenceAction): boolean {
  if (!role) return false;
  return (ROLE_PERMISSIONS[role] || []).includes(action);
}

export const ROLE_CATALOG = Object.entries(ROLE_LABELS).map(([key, label]) => ({
  key: key as Role,
  label,
  permissions: ROLE_PERMISSIONS[key] || [],
}));

export function requirePermission(action: IntelligenceAction) {
  return (req: Request, res: Response, next: NextFunction) => {
    const role = (req as any).user?.role;
    if (!hasPermission(role, action)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `El rol ${ROLE_LABELS[role || ''] || role || 'desconocido'} no tiene permiso para "${action}"`,
      });
    }
    next();
  };
}

/** Verifica que el usuario con rol supervisor_sede solo opere sobre sus sedes asignadas. */
export function assertSedeScope(role: string | undefined, allowedSedeIds: string[], sedeId?: string | null): boolean {
  if (role !== 'supervisor_sede') return true;
  if (!sedeId) return false;
  return allowedSedeIds.includes(sedeId);
}
