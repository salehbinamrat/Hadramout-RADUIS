import { NextResponse } from 'next/server';
import { getAppVersion } from '@/server/app-version';
import { prisma } from '@/server/db/client';

export const dynamic = 'force-dynamic';
export async function GET() {
  let dbReady=false;
  try { await prisma.$queryRaw`SELECT 1`; dbReady=true; } catch { /* no raw database details */ }
  return NextResponse.json({ name:'Hadramout Radius API',version:getAppVersion(),status:dbReady?'ok':'unavailable',dbReady,
    commit:process.env.NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT || 'unknown',timestamp:new Date().toISOString(),uptimeSeconds:Math.round(process.uptime()) },
    {status:dbReady?200:503,headers:{'Cache-Control':'no-store'}});
}
