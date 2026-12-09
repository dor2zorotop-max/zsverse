use crate::error::AppError;

pub fn source_config(source: &str) -> Result<(&'static str, &'static str), AppError> {
    match source {
        "xiaohongshu-qianfan" => Ok(("xiaohongshu-qianfan", "ark.xiaohongshu.com")),
        "xiaohongshu-public" => Ok(("xiaohongshu-web", "www.xiaohongshu.com")),
        "xianyu-public" => Ok(("xianyu", "www.goofish.com")),
        _ => Err(AppError::invalid_input("Unknown discovery source")),
    }
}
