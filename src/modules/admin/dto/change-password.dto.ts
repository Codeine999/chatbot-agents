import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * The signed-in admin changes their own password: the current one once, the
 * new one twice. Length rules match create/update.
 */
export class ChangePasswordDto extends createZodDto(
  z
    .object({
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(8).max(128),
      confirmPassword: z.string(),
    })
    .strict()
    .refine((body) => body.newPassword === body.confirmPassword, {
      message: 'New passwords do not match',
      path: ['confirmPassword'],
    })
    .refine((body) => body.newPassword !== body.currentPassword, {
      message: 'New password must differ from the current password',
      path: ['newPassword'],
    }),
) {}
