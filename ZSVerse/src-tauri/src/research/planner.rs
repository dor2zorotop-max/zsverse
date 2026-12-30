use crate::{
    acquisition::domain::TargetPlatform, error::AppError, research::domain::ResearchRequest,
};

pub struct ResearchQueryPlanner;

impl ResearchQueryPlanner {
    pub fn plan(request: &ResearchRequest) -> Result<Vec<String>, AppError> {
        request.validate()?;
        let platform = match request.target_platform {
            TargetPlatform::Xiaohongshu => "小红书",
            TargetPlatform::Xianyu => "闲鱼",
        };
        let time_term = match request.time_window {
            crate::research::domain::ResearchTimeWindow::Last24Hours => "过去24小时",
            crate::research::domain::ResearchTimeWindow::Last3Days => "过去3天",
            crate::research::domain::ResearchTimeWindow::Last7Days => "过去7天",
            crate::research::domain::ResearchTimeWindow::Last15Days => "过去15天",
            crate::research::domain::ResearchTimeWindow::Last30Days => "过去30天",
            crate::research::domain::ResearchTimeWindow::Last2Months => "过去2个月",
            crate::research::domain::ResearchTimeWindow::Last3Months => "过去3个月",
            crate::research::domain::ResearchTimeWindow::Last4Months => "过去4个月",
            crate::research::domain::ResearchTimeWindow::Last6Months => "过去6个月",
        };
        let mut queries = vec![format!(
            "{} {} {}",
            request.topic.trim(),
            platform,
            time_term
        )];
        for suffix in ["最新信息", "相关帖子", "公开报道", "来源核实"] {
            if queries.len() >= request.max_queries as usize {
                break;
            }
            queries.push(format!(
                "{} {} {} {}",
                request.topic.trim(),
                platform,
                time_term,
                suffix
            ));
        }
        let cutoff = request
            .time_window
            .start(chrono::Utc::now())
            .format("%Y-%m-%d")
            .to_string();
        for query in &mut queries {
            query.push_str(&format!(
                "; after:{cutoff}; region:{}; language:{}; platform:{}",
                request.region,
                request.language,
                request.target_platform.as_str()
            ));
            if let Some(intent) = &request.user_intent {
                query.push_str(&format!("; intent:{intent}"));
            }
        }
        queries.truncate(request.max_queries as usize);
        Ok(queries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::research::domain::ResearchTimeWindow;

    fn request(platform: TargetPlatform, max_queries: u8) -> ResearchRequest {
        ResearchRequest {
            topic: "APP定制".to_owned(),
            target_platform: platform,
            time_window: ResearchTimeWindow::Last7Days,
            language: "zh-CN".to_owned(),
            region: "CN".to_owned(),
            max_queries,
            user_intent: None,
        }
    }

    #[test]
    fn planner_is_deterministic_and_bounded() {
        let first = ResearchQueryPlanner::plan(&request(TargetPlatform::Xiaohongshu, 5)).unwrap();
        let second = ResearchQueryPlanner::plan(&request(TargetPlatform::Xiaohongshu, 5)).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.len(), 5);
        assert!(first.iter().all(|query| query.contains("过去7天")));
    }

    #[test]
    fn planner_is_platform_aware() {
        let xianyu = ResearchQueryPlanner::plan(&request(TargetPlatform::Xianyu, 1)).unwrap();
        let xiaohongshu =
            ResearchQueryPlanner::plan(&request(TargetPlatform::Xiaohongshu, 1)).unwrap();
        assert!(xianyu[0].contains("闲鱼"));
        assert!(xiaohongshu[0].contains("小红书"));
    }
}
