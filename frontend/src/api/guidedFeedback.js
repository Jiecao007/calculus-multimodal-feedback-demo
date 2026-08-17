export async function fetchGuidedFeedback({ problem, selectedIndex }) {
  const response = await fetch('/api/guided-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problem, selectedIndex }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Could not generate guided feedback');
  }

  return response.json();
}
