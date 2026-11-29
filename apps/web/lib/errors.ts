export const NETWORK_ERROR_MESSAGE =
  'We could not reach the server. Check your connection. Your details and photos are kept, so you can try again.';

export function messageForStatus(status: number): string {
  switch (status) {
    case 429:
      return 'Too many reports from this connection. Please wait a while and try again.';
    case 403:
      return 'We could not verify that you are a person. Please retry the check below and send again.';
    case 400:
      return 'Something in the report was not accepted. Please check the details and photos and try again.';
    case 415:
      return 'One of the photos could not be read. Please remove it and take it again.';
    case 413:
      return 'A photo is too large to send. Please remove it and take it again.';
    default:
      return 'Something went wrong on our side. Your details are kept, please try again.';
  }
}
