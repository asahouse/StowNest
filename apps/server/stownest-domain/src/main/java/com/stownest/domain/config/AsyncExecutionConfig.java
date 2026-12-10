package com.stownest.domain.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.support.TaskExecutorAdapter;
import org.springframework.scheduling.annotation.EnableAsync;

import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * 异步执行器配置：使用 Java 21 虚拟线程承接事务提交后的向量生成与异步回填任务，避免占用数据库/Web 线程。
 */
@Configuration
@EnableAsync
public class AsyncExecutionConfig {

    public static final String VIRTUAL_TASK_EXECUTOR = "stownestVirtualTaskExecutor";

    @Bean(name = VIRTUAL_TASK_EXECUTOR)
    public Executor stownestVirtualTaskExecutor() {
        return new TaskExecutorAdapter(Executors.newVirtualThreadPerTaskExecutor());
    }
}
