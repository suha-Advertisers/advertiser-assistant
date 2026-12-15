// المعلن التالي الذي يحتاج استكمالًا، بترتيب قائمة المعلنين نفسه (بعد الحالي، ثم يلتف إلى البداية). يعيد null إن لم يبقَ غيره.
export function nextIncomplete(list, currentId, status = 'needs_completion') {
  const i = list.findIndex((a) => a.id === currentId);
  const after = i < 0 ? list : [...list.slice(i + 1), ...list.slice(0, i)];
  return after.find((a) => a.status === status && a.id !== currentId)?.id ?? null;
}
