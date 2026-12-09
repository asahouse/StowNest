package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.ActivityLogEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface ActivityLogMapper extends BaseMapper<ActivityLogEntity> {
}
