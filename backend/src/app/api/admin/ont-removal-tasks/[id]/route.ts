import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { finishPendingOntTask } from '@/lib/ont-task-transition';
import { logActivity } from '@/server/services/activity-log.service';
import { notifyOntTaskAssignees } from '@/server/services/ont-removal-task.service';

// PATCH - admin cancels a pending ONT removal task
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { id } = await params;
    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'بيانات الطلب غير صالحة.' }, { status: 400 });
    const rawReason = (body as Record<string, unknown>).cancelReason;
    if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') return NextResponse.json({ error: 'سبب الإلغاء غير صالح.' }, { status: 400 });
    const cancelReason = typeof rawReason === 'string' ? rawReason.trim() : null;

    const task = await prisma.ontRemovalTask.findUnique({ where: { id } });
    if (!task) {
      return NextResponse.json({ error: 'Task tidak ditemukan' }, { status: 404 });
    }
    if (task.status !== 'PENDING') {
      return NextResponse.json({ error: 'Task sudah tidak pending' }, { status: 400 });
    }

    const updated = await prisma.$transaction(tx => finishPendingOntTask(
      task,
      where => tx.ontRemovalTask.updateMany({
        where,
        data: {
          status: 'CANCELLED',
          cancelReason: cancelReason || null,
          cancelledBy: authCheck.userId,
          cancelledAt: new Date(),
        },
      }),
      () => tx.ontRemovalTask.findUniqueOrThrow({ where: { id } }),
    ));
    if (!updated) return NextResponse.json({ error: 'تغيرت المهمة أو أُغلقت بالفعل. حدّث القائمة.' }, { status: 409 });

    await notifyOntTaskAssignees(task, {
      type: 'ont-task-cancelled',
      title: 'Tugas Cabut ONT Dibatalkan',
      body: `Task cabut ONT untuk ${task.username} dibatalkan oleh admin.`,
    });

    await logActivity({
      userId: authCheck.userId,
      username: (authCheck.session.user as any)?.username || 'Admin',
      userRole: (authCheck.session.user as any)?.role,
      action: 'CANCEL_ONT_REMOVAL_TASK',
      description: `Membatalkan task cabut ONT untuk ${task.username}`,
      module: 'ont-removal',
      status: 'success',
      request: req,
      metadata: { username: task.username, cancelReason },
    });

    return NextResponse.json({ success: true, task: updated });
  } catch (error) {
    console.error('ONT removal task cancel error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
