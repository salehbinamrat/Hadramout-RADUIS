/** HTTP success alone is not enough: the list endpoint can return success:false. */
export function validGenieDeviceList(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return data.success === true && Array.isArray(data.devices) &&
    data.devices.every(device => device && typeof device === 'object' &&
      typeof device._id === 'string' && device._id.length > 0);
}

/** A detail response must identify the very device requested. */
export function validGenieDeviceDetail(value: unknown, requestedId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  if (data.success !== true || !data.device || typeof data.device !== 'object') return false;
  const device = data.device as Record<string, unknown>;
  return device._id === requestedId && typeof device.pppoeStatus === 'string' &&
    Array.isArray(device.wlanConfigs) && Array.isArray(device.connectedDevices);
}

/** 202 means queued, not execution confirmation. Other successful responses only confirm acceptance. */
export function genieTaskMessage(queued: boolean): string {
  return queued ? 'أضيف الأمر إلى قائمة الانتظار؛ لم يُؤكد التنفيذ على الجهاز.' : 'قبل الخادم الأمر؛ تحقق من حالة الجهاز لتأكيد التنفيذ.';
}
