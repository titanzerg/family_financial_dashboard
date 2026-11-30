export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

export class NotFoundError extends ValidationError {
  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}
