package com.stownest.domain.service;

import com.stownest.auth.spi.HouseholdMemberRoleLoader;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import org.springframework.stereotype.Service;

import java.util.Optional;

@Service
public class DbHouseholdMemberRoleLoader implements HouseholdMemberRoleLoader {

    private final HouseholdMemberMapper householdMemberMapper;

    public DbHouseholdMemberRoleLoader(HouseholdMemberMapper householdMemberMapper) {
        this.householdMemberMapper = householdMemberMapper;
    }

    @Override
    public Optional<HouseholdRole> loadRole(Long householdId, Long userId) {
        String role = householdMemberMapper.findRole(householdId, userId);
        if (role == null || role.isBlank()) {
            return Optional.empty();
        }
        return Optional.of(HouseholdRole.valueOf(role));
    }
}
