export interface Mailer {
  send(to: string, subject: string, body: string): Promise<void>;
}

export class SmtpMailer implements Mailer {
  async send(to: string, subject: string, body: string): Promise<void> {
    void [to, subject, body];
  }
}
