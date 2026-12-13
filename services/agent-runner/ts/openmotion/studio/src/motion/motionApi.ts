export async function motionApi<T>(path: string, init?: RequestInit, projectId?: string): Promise<T> {
  const response = await fetch('/motion-api' + path
    + (projectId ? (path.includes('?') ? '&' : '?') + 'projectId=' + encodeURIComponent(projectId) : ''), init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '本地工作室连接失败');
  return data as T;
}
