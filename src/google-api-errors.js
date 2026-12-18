export function parseGoogleApiError(status, data, serviceName, projectId) {
  const message = data?.error?.message || `Google API error (${status})`;
  const details = Array.isArray(data?.error?.details) ? data.error.details : [];
  const serviceDisabledInfo = details.find(
    (d) => d?.reason === 'SERVICE_DISABLED' || d?.reason === 'ACCESS_NOT_CONFIGURED'
  );

  const looksDisabled =
    Boolean(serviceDisabledInfo) ||
    (status === 403 &&
      (message.includes('has not been used in project') ||
        message.includes('is disabled') ||
        message.includes('SERVICE_DISABLED') ||
        message.includes('accessNotConfigured')));

  if (looksDisabled) {
    const detectedService = serviceDisabledInfo?.metadata?.service || serviceName;
    return {
      apiDisabled: true,
      service: detectedService,
      projectId,
      activationUrl: `https://console.developers.google.com/apis/api/${detectedService}/overview?project=${projectId}`,
      message,
    };
  }

  return {
    apiDisabled: false,
    message,
  };
}
