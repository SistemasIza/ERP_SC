import { supabase } from '../../core/config/supabase';

export interface Sede {
  id: string;
  organization_id?: string | null;
  name: string;
  code?: string | null;
  address?: string | null;
  phone?: string | null;
  created_at?: string;
}

export const getSedes = async (organizationId?: string): Promise<Sede[]> => {
  try {
    let query = supabase.from('sedes').select('*').order('name', { ascending: true });
    if (organizationId) {
      query = query.eq('organization_id', organizationId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as Sede[];
  } catch (error) {
    console.error('Error fetching sedes:', error);
    throw error;
  }
};

export const createSede = async (sedeData: Partial<Sede>): Promise<Sede> => {
  try {
    const { name, code, address, phone, organization_id } = sedeData;
    const { data, error } = await supabase
      .from('sedes')
      .insert({
        name,
        code: code ?? null,
        address: address ?? null,
        phone: phone ?? null,
        ...(organization_id ? { organization_id } : {}),
      })
      .select()
      .single();
    if (error) throw error;
    return data as Sede;
  } catch (error) {
    console.error('Error creating sede:', error);
    throw error;
  }
};

export const updateSede = async (id: string, sedeData: Partial<Sede>): Promise<Sede> => {
  try {
    const { name, code, address, phone } = sedeData;
    const { data, error } = await supabase
      .from('sedes')
      .update({
        ...(name !== undefined ? { name } : {}),
        ...(code !== undefined ? { code } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(phone !== undefined ? { phone } : {}),
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data as Sede;
  } catch (error) {
    console.error('Error updating sede:', error);
    throw error;
  }
};

export const deleteSede = async (id: string): Promise<void> => {
  try {
    const { error } = await supabase.from('sedes').delete().eq('id', id);
    if (error) throw error;
  } catch (error) {
    console.error('Error deleting sede:', error);
    throw error;
  }
};
