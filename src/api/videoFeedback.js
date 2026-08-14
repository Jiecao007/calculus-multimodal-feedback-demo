export async function fetchVideoFeedback({ problem, selectedIndex, studentResponse, feedbackVersion, variant }) {
  const response = await fetch('/api/video-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problem, selectedIndex, studentResponse, feedbackVersion, variant }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Could not generate video feedback');
  }

  return response.json();
}
