/** Default text of the site pages (Terms, Privacy, ...), seeded when a page doesn't exist yet. Shared with the
 * interest assessments' opening check, which treats this text as "not written yet". */
// Default content for each page - used when page doesn't exist yet
export const DEFAULT_PAGES: Record<string, { title: string; content: string }> = {
  terms: {
    title: 'Terms of Service',
    content: `Terms of Service for NowTransformed Coaching Program

1. Agreement to Terms
By enrolling in the NowTransformed Coaching Program, you agree to be bound by these Terms of Service.

2. Program Description
The NowTransformed Coaching Program provides comprehensive training, resources, and support to build your coaching practice. The program includes:
- Complete coaching certification program
- Personal development workbook
- Access to our coaching platform
- Ongoing mentorship and support
- Marketing and business development resources

3. Enrollment
Enrollment is subject to approval by NowTransformed administration. Acceptance into the program is at the sole discretion of NowTransformed.

4. Conduct
Participants are expected to maintain professional conduct at all times, treat fellow participants with respect, and comply with all program guidelines.

5. Intellectual Property
All program materials, including but not limited to training content, workbooks, and resources, are the intellectual property of NowTransformed and may not be reproduced or distributed without written permission.

6. Limitation of Liability
NowTransformed is not liable for any indirect, incidental, or consequential damages arising from participation in the program.

7. Modifications
NowTransformed reserves the right to modify these terms at any time. Participants will be notified of any material changes.

8. Contact
For questions about these terms, contact us at info@stageoneinaction.com.`,
  },
  privacy: {
    title: 'Privacy Policy',
    content: `Privacy Policy for NowTransformed

Effective Date: January 1, 2026

1. Information We Collect
We collect information you provide directly to us, including:
- Name, email address, and phone number
- Business information (company name, website, services)
- Payment information (processed securely through third-party providers)
- Assessment and survey responses

2. How We Use Your Information
We use the information we collect to:
- Process your enrollment and manage your account
- Provide and improve our coaching program
- Communicate with you about the program
- Send administrative notices and updates

3. Information Sharing
We do not sell, trade, or rent your personal information to third parties. We may share information with:
- Service providers who assist in operating our platform
- As required by law or to protect our rights

4. Data Security
We implement appropriate security measures to protect your personal information. However, no method of transmission over the Internet is 100% secure.

5. Your Rights
You have the right to:
- Access your personal information
- Request correction of inaccurate data
- Request deletion of your data (subject to legal requirements)

6. Cookies
Our platform may use cookies to enhance your experience. You can configure your browser to reject cookies, though some features may not function properly.

7. Changes to This Policy
We may update this privacy policy from time to time. We will notify you of any material changes.

8. Contact Us
For questions about this privacy policy, contact us at info@stageoneinaction.com.`,
  },
  'refund-policy': {
    title: 'Non-Refundable Policy',
    content: 'I understand that the program fee is non-refundable once payment is made.',
  },
  'acceptance-letter': {
    title: 'Acceptance Letter',
    content: `We are pleased to welcome you to the NowTransformed Coaching Program. As a member of our community, you will have access to comprehensive training, resources, and support to build your coaching practice.

The program includes:
- Complete coaching certification program
- Personal development workbook
- Access to our coaching platform
- Ongoing mentorship and support
- Marketing and business development resources

Please review and accept the following terms to proceed.`,
  },
}
