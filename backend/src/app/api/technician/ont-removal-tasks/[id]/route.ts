import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { jwtVerify } from 'jose';
import { TECH_JWT_SECRET } from '@/server/auth/technician-secret';
import { finishPendingOntTask, parseOntTaskAction } from '@/lib/ont-task-transition';
import { reconcileOntTasks } from '@/server/services/ont-removal-task.service';
import { notifyAdmins, pushToCustomer } from '@/server/services/notifications/event-notices.service';

async function verifyTechnician(req: NextRequest) {
  const token = req.cookies.get('technician-token')?.value;
  if (!token) return null;
  try {
    const secret = TECH_JWT_SECRET;
    const { payload } = await jwtVerify(token, secret);
    if (payload.type === 'admin_user') {
      const adminUser = await prisma.adminUser.findUnique({
        where: { id: payload.id as string },
        select: { id: true, name: true, phone: true, isActive: true, role: true },
      });
      if (!adminUser?.isActive || adminUser.role !== 'TECHNICIAN') return null;
      return { id: adminUser.id, name: adminUser.name ?? '', phoneNumber: adminUser.phone ?? '', isActive: true };
    }
    const tech = await prisma.technician.findUnique({
      where: { id: payload.id as string },
      select: { id: true, name: true, phoneNumber: true, isActive: true },
    });
    return tech?.isActive ? tech : null;
  } catch {
    return null;
  }
}

// PATCH — technician completes or cancels their own ONT removal task
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const tech = await verifyTechnician(req);
  if (!tech) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { id } = await params;
    const input = parseOntTaskAction(await req.json().catch(() => null));
    if (!input) return NextResponse.json({ error: 'إجراء المهمة أو الملاحظات غير صالحة.' }, { status: 400 });
    const { action, notes } = input;

    const task = await prisma.ontRemovalTask.findUnique({ where: { id } });
    if (!task) {
      return NextResponse.json({ error: 'المهمة غير موجودة' }, { status: 404 });
    }

    // Ownership check — a technician may only act on their own assigned tasks.
    if (task.assignedTechnicianId !== tech.id) {
      return NextResponse.json({ error: 'المهمة غير مسندة إليك' }, { status: 403 });
    }
    // The customer may have paid or been re-activated since the task was made.
    await reconcileOntTasks([task.username]);
    const current = await prisma.ontRemovalTask.findUnique({ where: { id } });
    if (!current || current.status !== 'PENDING') {
      return NextResponse.json({ error: 'المهمة لم تعد معلقة؛ ربما أغلقت أو استأنف المشترك الخدمة' }, { status: 400 });
    }

    if (current.assignedTechnicianId !== tech.id) return NextResponse.json({ error: 'تغير إسناد المهمة.' }, { status: 403 });
    const updated = await prisma.$transaction(tx => finishPendingOntTask(
      current,
      where => tx.ontRemovalTask.updateMany({
        where,
        data: action === 'complete'
          ? { status: 'COMPLETED', completedAt: new Date(), completedNotes: notes || null, completedById: tech.id, completedByRole: 'technician' }
          : { status: 'CANCELLED', cancelledBy: tech.id, cancelledAt: new Date(), cancelReason: notes || null },
      }),
      () => tx.ontRemovalTask.findUniqueOrThrow({ where: { id } }),
    ));
    if (!updated) return NextResponse.json({ error: 'تغيرت المهمة أو أُغلقت بالفعل. حدّث القائمة.' }, { status: 409 });

    await notifyAdmins({
      type: 'ont_task_update',
      title: action === 'complete' ? 'تم الإبلاغ عن إزالة ONT' : 'ألغى الفني مهمة إزالة ONT',
      message: action === 'complete'
        ? `${tech.name || 'Teknisi'} melaporkan ONT ${task.username} sudah dicabut${notes ? `: ${String(notes).slice(0, 80)}` : ''}.`
        : `${tech.name || 'Teknisi'} membatalkan cabut ONT ${task.username}${notes ? `: ${String(notes).slice(0, 80)}` : ''}.`,
      link: '/admin/ont-removal-tasks',
    });

    return NextResponse.json({ success: true, task: updated });
  } catch (error) {
    console.error('Technician ONT removal task update error:', error);
    return NextResponse.json({ error: 'خطأ داخلي في الخادم' }, { status: 500 });
  }
}
