import { body } from 'express-validator';

const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_\-+=\[{\]};:'",<.>/?\\|`~]).+$/;

const STRONG_PASSWORD_MSG =
  'Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character';

const usernameRule = () =>
  body('username')
    .isLength({ min: 3, max: 20 })
    .withMessage('Username must be between 3 and 20 characters')
    .matches(/^[a-zA-Z0-9_]+$/)
    .withMessage('Username can only contain letters, numbers, and underscores');

const emailRule = () =>
  body('email')
    .isEmail()
    .withMessage('Please provide a valid email')
    .normalizeEmail();

const strongPasswordRule = (field = 'password') =>
  body(field)
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(STRONG_PASSWORD_REGEX)
    .withMessage(STRONG_PASSWORD_MSG);

const fullNameRule = (optional = false) => {
  const chain = body('fullName');
  const scoped = optional ? chain.optional() : chain;
  return scoped
    .trim()
    .isLength({ min: 2, max: 50 })
    .withMessage('Full name must be between 2 and 50 characters');
};

export const registerValidation = [
  usernameRule(),
  emailRule(),
  strongPasswordRule('password'),
  body('confirmPassword').custom((value, { req }) => {
    if (value !== req.body.password) {
      throw new Error('Passwords do not match');
    }
    return true;
  }),
  fullNameRule(false),
];

export const adminCreateUserValidation = [
  usernameRule(),
  emailRule(),
  strongPasswordRule('password'),
  fullNameRule(false),
  body('type')
    .optional()
    .isIn(['user', 'admin'])
    .withMessage('Account type must be either user or admin'),
];

export const loginValidation = [
  body('usernameOrEmail')
    .notEmpty()
    .withMessage('Username or email is required'),

  body('password')
    .notEmpty()
    .withMessage('Password is required'),
];

export const passwordResetValidation = [
  strongPasswordRule('newPassword'),
];

export const profileUpdateValidation = [
  fullNameRule(true),
];

export const changePasswordValidation = [
  body('currentPassword')
    .notEmpty()
    .withMessage('Current password is required'),
  strongPasswordRule('newPassword'),
];
