import { createClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta as any).env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = (import.meta as any).env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = !!(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured 
  ? createClient(supabaseUrl, supabaseAnonKey)
  : ({
      from: () => {
        const createMockBuilder = (isSingle = false) => {
          const builder: any = {
            then: (resolve: any) => resolve({ data: isSingle ? null : [], error: null }),
            catch: (reject: any) => reject({ data: isSingle ? null : [], error: null }),
          };
          return new Proxy(builder, {
            get: (target, prop) => {
              if (prop === 'then') return target.then;
              if (prop === 'catch') return target.catch;
              if (prop === 'single') return () => createMockBuilder(true);
              return () => builder;
            }
          });
        };
        return createMockBuilder();
      }
    } as any);


