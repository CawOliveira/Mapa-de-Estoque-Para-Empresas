import { createClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta as any).env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = (import.meta as any).env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = !!(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured 
  ? createClient(supabaseUrl, supabaseAnonKey)
  : {
      from: () => {
        const mock = {
          select: () => mock,
          eq: () => mock,
          order: () => mock,
          limit: () => mock,
          single: () => mock,
          upsert: () => Promise.resolve({ data: null, error: null }),
          delete: () => mock,
          then: (resolve: any) => resolve({ data: [], error: null }),
          catch: (reject: any) => reject(new Error("Supabase not configured")),
        };
        return mock;
      }
    } as any;
