class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def err(code: str, message: str, status: int = 400) -> ApiError:
    return ApiError(status, code, message)
